#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <DNSServer.h>
#include <EEPROM.h>
#include <LittleFS.h>
#include <Hash.h>
#include <math.h>
extern "C" {
#include <user_interface.h>
}
#include "game_html.h"

namespace {
const char* AP_SSID = "SlowRoads-ESP8266";
const char* AP_PASS = "drivingsim54";
const IPAddress AP_IP(192, 168, 4, 1);
const IPAddress AP_NETMASK(255, 255, 255, 0);
const uint8_t DNS_PORT = 53;
const uint16_t SSE_PORT = 81;
const uint16_t WS_PORT = 82;
const uint32_t SAVE_MAGIC = 0x53523832UL; // "SR82"
const uint32_t IDLE_DROP_MS = 180000UL;   // 3 minutes untouched -> 80 MHz (no active WS client)
const uint32_t RENDER_DROP_MS = 8000UL;   // Drop to 80 MHz after page render settles (no active WS client)
const uint32_t MP_TIMEOUT_MS = 4500UL;    // Free stale WS slot if silent > 4.5s (heartbeat is <= 2s)
const uint8_t MAX_HTTP_STREAMS = 2;       // Concurrent non-blocking HTTP PROGMEM / LittleFS streams

// Physical switches (active LOW via INPUT_PULLUP -> GND)
const uint8_t PIN_W = D3; // GPIO0
const uint8_t PIN_A = D2; // GPIO4
const uint8_t PIN_D = D1; // GPIO5

// Dedicated LEDs (active HIGH -> LED + resistor -> GND)
const uint8_t PIN_LED_D0 = D0; // GPIO16: blinks once (10-200ms) on D1/D2/D3 press
const uint8_t PIN_LED_D8 = D8; // GPIO15: blinks while uploading MP3 files

struct SaveData {
  uint32_t magic;
  float totalKm;
};

struct MpSlot {
  WiFiClient sock;
  String cid;
  String role; // "host" (slot 0), "drive" or "pass" (slot 1), "" while choosing
  bool active;
  uint8_t txFails;
  uint32_t lastSeenMs;
  uint16_t maxAvW;
  uint8_t latestBin[40];
  uint8_t latestBinLen;
  bool hasLatestBin;
  bool hasPendingW;
  int8_t pendingW;
  bool hasPendingB;
  int8_t pendingB;
  String pendingCfg;
  uint8_t rx[560];
  uint16_t rxLen;
};

struct HttpStreamSlot {
  WiFiClient client;
  File file;
  bool active;
  bool isProgmem;
  size_t pgmOff;
  size_t remaining;
  uint32_t lastProgressMs;
  uint8_t buf[512];
  uint16_t bufLen;
  uint16_t bufPos;
};

DNSServer dnsServer;
ESP8266WebServer server(80);
WiFiServer hwServer(SSE_PORT);
WiFiServer wsServer(WS_PORT);
WiFiClient sseClients[2];
MpSlot mpSlots[2];
HttpStreamSlot httpStreams[MAX_HTTP_STREAMS];
uint8_t apChannel = 1;

SaveData savedState = {SAVE_MAGIC, 0.0f};
float lastCommittedKm = 0.0f;
bool dirtyKmSave = false;
uint32_t lastLedMs = 0;
uint32_t ledOffMs = 0;
bool ledPulseOn = false;
uint32_t lastStatusMs = 0;
uint8_t lastClients = 255;

// D0 & D8 LED state
uint16_t d0PulseMs = 50;
bool d0Active = false;
uint32_t d0OffMs = 0;
bool uploadingNow = false;

// Dynamic CPU power governor (160 MHz active -> 80 MHz single-client battery saver; NEVER sleeps with 2 players)
uint8_t cpuMhz = 160;
uint32_t lastActivityMs = 0;
uint32_t lastMpTrafficMs = 0;
uint32_t postRenderAtMs = 0;
bool pendingRenderDrop = false;
bool busyTransfer = false;

// Shared settings JSON persisted in /cfg.txt (never stores graphics settings)
String savedCfgJson = "{}";
int8_t savedWeatherIdx = -1;
int8_t savedBiomeIdx = -1;
bool dirtyCfgSave = false;
String lastMusJson = "";
uint32_t mp3Rev = 1;

// Physical switches & SSE
uint8_t rawMask = 0;
uint8_t stableMask = 0;
uint8_t prevStableMask = 0;
uint8_t lastPushedMask = 255;
uint32_t debounceMs = 0;
uint32_t lastSseBeatMs = 0;

// MP3 upload state (streamed chunk-by-chunk straight into LittleFS)
File upFile;
uint32_t upId = 0;
size_t upBytes = 0;
size_t upFreeBudget = 0;
String upOrigName;
String upPath;
bool upOk = false;
bool upOverflow = false;

uint8_t activeSlotCount() {
  uint8_t c = 0;
  for (int i = 0; i < 2; i++) if (mpSlots[i].active) c++;
  return c;
}

uint8_t activeHttpStreamCount() {
  uint8_t c = 0;
  for (uint8_t i = 0; i < MAX_HTTP_STREAMS; i++) if (httpStreams[i].active) c++;
  return c;
}

void closeHttpStream(uint8_t idx) {
  HttpStreamSlot& s = httpStreams[idx];
  if (s.file) s.file.close();
  s.client = WiFiClient();
  s.active = false;
  s.isProgmem = false;
  s.pgmOff = 0;
  s.remaining = 0;
  s.bufLen = 0;
  s.bufPos = 0;
  busyTransfer = (activeHttpStreamCount() > 0);
}

bool startHttpStream(WiFiClient client, bool isProgmem, size_t pgmOff, File file, size_t totalBytes) {
  int slot = -1;
  for (uint8_t i = 0; i < MAX_HTTP_STREAMS; i++) {
    if (!httpStreams[i].active) { slot = i; break; }
  }
  if (slot < 0) {
    // Replace oldest stream slot if all busy
    uint8_t oldest = 0;
    for (uint8_t i = 1; i < MAX_HTTP_STREAMS; i++) {
      if (httpStreams[i].lastProgressMs < httpStreams[oldest].lastProgressMs) oldest = i;
    }
    closeHttpStream(oldest);
    slot = oldest;
  }
  HttpStreamSlot& s = httpStreams[slot];
  s.client = client;
  s.client.setNoDelay(true);
  s.file = file;
  s.isProgmem = isProgmem;
  s.pgmOff = pgmOff;
  s.remaining = totalBytes;
  s.bufLen = 0;
  s.bufPos = 0;
  s.lastProgressMs = millis();
  s.active = true;
  busyTransfer = true;
  return true;
}

void pumpHttpStreams() {
  uint32_t now = millis();
  bool anyMp = activeSlotCount() > 0;
  for (uint8_t i = 0; i < MAX_HTTP_STREAMS; i++) {
    HttpStreamSlot& s = httpStreams[i];
    if (!s.active) continue;
    if (!s.client || !s.client.connected()) {
      closeHttpStream(i);
      continue;
    }
    if (s.bufPos >= s.bufLen && s.remaining == 0) {
      if (now - s.lastProgressMs > 800) closeHttpStream(i);
      continue;
    }
    if (now - s.lastProgressMs > 4000) {
      s.client.stop(1);
      closeHttpStream(i);
      continue;
    }

    int avW = s.client.availableForWrite();
    // Reserve TCP buffer headroom for WebSocket binary/text frames when MP players are driving
    if (anyMp && !s.isProgmem && (now - lastMpTrafficMs < 1500)) {
      if (avW < 1024) continue;
    }
    int minAv = (anyMp && !s.isProgmem) ? 1024 : 128;
    if (avW < minAv) continue;

    if (s.bufPos >= s.bufLen && s.remaining > 0) {
      size_t want = s.remaining < sizeof(s.buf) ? s.remaining : sizeof(s.buf);
      if (s.isProgmem) {
        memcpy_P(s.buf, GAME_HTML_GZ + s.pgmOff, want);
        s.pgmOff += want;
        s.bufLen = static_cast<uint16_t>(want);
      } else {
        int n = s.file.read(s.buf, want);
        if (n <= 0) {
          s.remaining = 0;
          closeHttpStream(i);
          continue;
        }
        s.bufLen = static_cast<uint16_t>(n);
      }
      s.bufPos = 0;
      s.remaining -= s.bufLen;
    }

    if (s.bufPos < s.bufLen) {
      size_t pend = static_cast<size_t>(s.bufLen - s.bufPos);
      size_t cap = static_cast<size_t>(avW);
      if (anyMp && !s.isProgmem && cap > 512) cap = 512;
      size_t toSend = pend < cap ? pend : cap;
      if (toSend > 0) {
        size_t w = s.client.write(s.buf + s.bufPos, toSend);
        if (w > 0) {
          s.bufPos += static_cast<uint16_t>(w);
          s.lastProgressMs = now;
          lastActivityMs = now;
        }
      }
    }
    if (s.bufPos >= s.bufLen && s.remaining == 0 && s.file) {
      s.file.close();
    }
  }
}

void setCpuMhz(uint8_t mhz) {
  if (cpuMhz == mhz) return;
  system_update_cpu_freq(mhz);
  cpuMhz = mhz;
  Serial.printf("CPU frequency -> %u MHz\n", cpuMhz);
}

void markActivity(bool isRenderDone = false) {
  if (cpuMhz != 160) setCpuMhz(160);
  uint32_t now = millis();
  lastActivityMs = now;
  if (activeSlotCount() >= 1 || WiFi.softAPgetStationNum() >= 2) {
    pendingRenderDrop = false;
    return;
  }
  if (isRenderDone) {
    postRenderAtMs = now;
    pendingRenderDrop = true;
  } else {
    pendingRenderDrop = false;
  }
}

void triggerD0Pulse() {
  uint16_t dur = d0PulseMs;
  if (dur < 10) dur = 10;
  if (dur > 200) dur = 200;
  d0Active = true;
  d0OffMs = millis() + dur;
  digitalWrite(PIN_LED_D0, HIGH);
}

uint8_t readButtonsMask() {
  uint8_t m = 0;
  if (digitalRead(PIN_W) == LOW) m |= 1; // D3 -> W
  if (digitalRead(PIN_A) == LOW) m |= 2; // D2 -> A
  if (digitalRead(PIN_D) == LOW) m |= 4; // D1 -> D
  return m;
}

void pushSseMask(uint8_t mask) {
  bool any = false;
  for (int i = 0; i < 2; i++) {
    if (sseClients[i] && sseClients[i].connected()) {
      any = true;
    } else if (sseClients[i]) {
      sseClients[i].stop();
    }
  }
  if (!any) return;
  char msg[20];
  int len = snprintf(msg, sizeof(msg), "data: %u\n\n", mask);
  for (int i = 0; i < 2; i++) {
    if (sseClients[i] && sseClients[i].connected()) {
      if (sseClients[i].availableForWrite() >= len) {
        sseClients[i].write(reinterpret_cast<const uint8_t*>(msg), len);
      } else {
        sseClients[i].stop();
      }
    }
  }
}

bool wsSendFrame(WiFiClient& c, uint8_t opcode, const char* data, size_t len, bool nonBlocking = false);

void handleHwSse() {
  uint32_t now = millis();
  uint8_t cur = readButtonsMask();
  if (cur != rawMask) {
    rawMask = cur;
    debounceMs = now;
  } else if ((now - debounceMs) >= 12 && cur != stableMask) {
    prevStableMask = stableMask;
    stableMask = cur;
    if ((stableMask & ~prevStableMask) != 0) {
      triggerD0Pulse();
    }
    char hmsg[8];
    int hlen = snprintf(hmsg, sizeof(hmsg), "H,%u", stableMask);
    for (int i = 0; i < 2; i++) {
      if (mpSlots[i].active) wsSendFrame(mpSlots[i].sock, 0x1, hmsg, hlen, true);
    }
    markActivity(false);
  }

  if (d0Active && static_cast<int32_t>(now - d0OffMs) >= 0) {
    d0Active = false;
    digitalWrite(PIN_LED_D0, LOW);
  }

  WiFiClient incoming = hwServer.accept();
  if (incoming) {
    incoming.setNoDelay(true);
    uint32_t t0 = millis();
    while (incoming.connected() && incoming.available() && (millis() - t0 < 6)) {
      String line = incoming.readStringUntil('\n');
      if (line == "\r" || line.length() == 0) break;
    }
    if (incoming.availableForWrite() >= 140) {
      incoming.print(
          F("HTTP/1.1 200 OK\r\n"
            "Content-Type: text/event-stream\r\n"
            "Cache-Control: no-cache\r\n"
            "Connection: keep-alive\r\n"
            "Access-Control-Allow-Origin: *\r\n\r\n"));
      incoming.printf("data: %u\n\n", stableMask);
    }

    int slot = -1;
    for (int i = 0; i < 2; i++) {
      if (!sseClients[i] || !sseClients[i].connected()) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      sseClients[0].stop();
      slot = 0;
    }
    sseClients[slot] = incoming;
  }

  if (stableMask != lastPushedMask || (now - lastSseBeatMs) >= 1500) {
    lastPushedMask = stableMask;
    lastSseBeatMs = now;
    pushSseMask(stableMask);
  }
}

/* ==================== WebSocket Multiplayer Relay (Port 82, Max 2 Players) ==================== */
void b64Enc20(const uint8_t in[20], char out[32]) {
  static const char* T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  int o = 0;
  for (int i = 0; i < 20; i += 3) {
    uint32_t v = static_cast<uint32_t>(in[i]) << 16;
    if (i + 1 < 20) v |= static_cast<uint32_t>(in[i + 1]) << 8;
    if (i + 2 < 20) v |= static_cast<uint32_t>(in[i + 2]);
    out[o++] = T[(v >> 18) & 63];
    out[o++] = T[(v >> 12) & 63];
    out[o++] = (i + 1 < 20) ? T[(v >> 6) & 63] : '=';
    out[o++] = (i + 2 < 20) ? T[v & 63] : '=';
  }
  out[o] = '\0';
}

bool wsSendFrame(WiFiClient& c, uint8_t opcode, const char* data, size_t len, bool nonBlocking) {
  if (!c || !c.connected() || len > 560) return false;
  uint8_t pkt[564];
  size_t hLen = 2;
  pkt[0] = 0x80 | (opcode & 0x0F);
  if (len < 126) {
    pkt[1] = static_cast<uint8_t>(len);
  } else {
    pkt[1] = 126;
    pkt[2] = static_cast<uint8_t>((len >> 8) & 0xFF);
    pkt[3] = static_cast<uint8_t>(len & 0xFF);
    hLen = 4;
  }
  size_t tot = hLen + len;
  if (nonBlocking && c.availableForWrite() < static_cast<int>(tot)) return false;
  if (len > 0) memcpy(pkt + hLen, data, len);
  size_t w = c.write(pkt, tot);
  return w == tot;
}

bool wsSendStr(WiFiClient& c, const String& s) {
  return wsSendFrame(c, 0x1, s.c_str(), s.length(), false);
}

void sendWelcomeTo(int idx) {
  if (!mpSlots[idx].active) return;
  int other = 1 - idx;
  String out;
  out.reserve(240 + savedCfgJson.length());
  char buf[224];
  snprintf(buf, sizeof(buf),
           "{\"t\":\"welcome\",\"id\":%d,\"role\":\"%s\",\"cnt\":%u,\"peer\":%s,\"peerRole\":\"%s\",\"hw\":%u,\"mp3rev\":%lu,\"weatherIdx\":%d,\"biomeIdx\":%d,\"cfg\":",
           idx + 1, mpSlots[idx].role.c_str(), activeSlotCount(),
           mpSlots[other].active ? "true" : "false",
           mpSlots[other].active ? mpSlots[other].role.c_str() : "",
           stableMask, static_cast<unsigned long>(mp3Rev), static_cast<int>(savedWeatherIdx), static_cast<int>(savedBiomeIdx));
  out += buf;
  out += savedCfgJson;
  out += '}';
  wsSendStr(mpSlots[idx].sock, out);
  if (savedWeatherIdx >= 0) {
    char wbuf[36];
    snprintf(wbuf, sizeof(wbuf), "{\"t\":\"weather\",\"w\":%d}", static_cast<int>(savedWeatherIdx));
    if (!wsSendFrame(mpSlots[idx].sock, 0x1, wbuf, strlen(wbuf), true)) {
      mpSlots[idx].hasPendingW = true;
      mpSlots[idx].pendingW = savedWeatherIdx;
    }
  }
  if (savedBiomeIdx >= 0) {
    char bbuf[36];
    snprintf(bbuf, sizeof(bbuf), "{\"t\":\"biome\",\"b\":%d}", static_cast<int>(savedBiomeIdx));
    if (!wsSendFrame(mpSlots[idx].sock, 0x1, bbuf, strlen(bbuf), true)) {
      mpSlots[idx].hasPendingB = true;
      mpSlots[idx].pendingB = savedBiomeIdx;
    }
  }
  if (mpSlots[other].active && lastMusJson.length() > 0 && mpSlots[1].role == "pass") {
    wsSendStr(mpSlots[idx].sock, lastMusJson);
  }
}

void sendPeerState(int dstIdx) {
  if (!mpSlots[dstIdx].active) return;
  int other = 1 - dstIdx;
  char buf[112];
  snprintf(buf, sizeof(buf),
           "{\"t\":\"peer\",\"present\":%s,\"id\":%d,\"role\":\"%s\"}",
           mpSlots[other].active ? "true" : "false",
           other + 1,
           mpSlots[other].active ? mpSlots[other].role.c_str() : "");
  wsSendFrame(mpSlots[dstIdx].sock, 0x1, buf, strlen(buf));
}

void broadcastMp3Sync() {
  char buf[48];
  snprintf(buf, sizeof(buf), "{\"t\":\"mp3sync\",\"rev\":%lu}", static_cast<unsigned long>(mp3Rev));
  for (int i = 0; i < 2; i++) {
    if (mpSlots[i].active) wsSendFrame(mpSlots[i].sock, 0x1, buf, strlen(buf));
  }
}

void flushDeferredKm(bool force = false) {
  uint8_t cnt = activeSlotCount();
  if (dirtyCfgSave && (force || cnt < 2)) {
    dirtyCfgSave = false;
    File cf = LittleFS.open("/cfg.txt", "w");
    if (cf) {
      cf.print(savedCfgJson);
      cf.close();
    }
  }
  if (!dirtyKmSave) return;
  float minStep = (cnt >= 2) ? 10.0f : (cnt == 1 ? 2.0f : 0.0f);
  if (!force && cnt > 0 && fabsf(savedState.totalKm - lastCommittedKm) < minStep) return;
  lastCommittedKm = savedState.totalKm;
  dirtyKmSave = false;
  EEPROM.put(0, savedState);
  EEPROM.commit();
}

void dropSlot(int idx) {
  if (mpSlots[idx].sock) mpSlots[idx].sock.stop();
  mpSlots[idx].active = false;
  mpSlots[idx].cid = "";
  mpSlots[idx].role = "";
  mpSlots[idx].txFails = 0;
  mpSlots[idx].rxLen = 0;
  mpSlots[idx].hasLatestBin = false;
  mpSlots[idx].latestBinLen = 0;
  mpSlots[idx].hasPendingW = false;
  mpSlots[idx].pendingW = -1;
  mpSlots[idx].hasPendingB = false;
  mpSlots[idx].pendingB = -1;
  mpSlots[idx].pendingCfg = "";
  mpSlots[idx].maxAvW = 0;

  if (idx == 0 && mpSlots[1].active) {
    // Promote surviving Client 2 -> Host (Client 1) cleanly so a passenger isn't stranded
    mpSlots[0].sock = mpSlots[1].sock;
    mpSlots[0].cid = mpSlots[1].cid;
    mpSlots[0].role = "host";
    mpSlots[0].active = true;
    mpSlots[0].txFails = mpSlots[1].txFails;
    mpSlots[0].lastSeenMs = mpSlots[1].lastSeenMs;
    mpSlots[0].maxAvW = mpSlots[1].maxAvW;
    mpSlots[0].latestBinLen = mpSlots[1].latestBinLen;
    mpSlots[0].hasLatestBin = mpSlots[1].hasLatestBin;
    if (mpSlots[1].hasLatestBin && mpSlots[1].latestBinLen > 0) {
      memcpy(mpSlots[0].latestBin, mpSlots[1].latestBin, mpSlots[1].latestBinLen);
    }
    mpSlots[0].hasPendingW = mpSlots[1].hasPendingW;
    mpSlots[0].pendingW = mpSlots[1].pendingW;
    mpSlots[0].hasPendingB = mpSlots[1].hasPendingB;
    mpSlots[0].pendingB = mpSlots[1].pendingB;
    mpSlots[0].pendingCfg = mpSlots[1].pendingCfg;
    mpSlots[0].rxLen = mpSlots[1].rxLen;
    if (mpSlots[1].rxLen > 0) memcpy(mpSlots[0].rx, mpSlots[1].rx, mpSlots[1].rxLen);
    mpSlots[1].sock = WiFiClient();
    mpSlots[1].active = false;
    mpSlots[1].cid = "";
    mpSlots[1].role = "";
    mpSlots[1].txFails = 0;
    mpSlots[1].rxLen = 0;
    mpSlots[1].hasLatestBin = false;
    mpSlots[1].latestBinLen = 0;
    mpSlots[1].hasPendingW = false;
    mpSlots[1].pendingW = -1;
    mpSlots[1].hasPendingB = false;
    mpSlots[1].pendingB = -1;
    mpSlots[1].pendingCfg = "";
    mpSlots[1].maxAvW = 0;
    sendWelcomeTo(0);
  } else if (mpSlots[1 - idx].active) {
    sendPeerState(1 - idx);
  }
  flushDeferredKm(false);
}

void parseD0FromCfg(const String& cfg) {
  int idx = cfg.indexOf("\"d0\":");
  if (idx >= 0) {
    long v = strtol(cfg.c_str() + idx + 5, nullptr, 10);
    if (v >= 10 && v <= 200) d0PulseMs = static_cast<uint16_t>(v);
  }
  int wi = cfg.indexOf("\"weatherIdx\":");
  if (wi >= 0) {
    long w = strtol(cfg.c_str() + wi + 13, nullptr, 10);
    if (w >= 0 && w <= 4) savedWeatherIdx = static_cast<int8_t>(w);
  }
  int bi = cfg.indexOf("\"biomeIdx\":");
  if (bi >= 0) {
    long b = strtol(cfg.c_str() + bi + 11, nullptr, 10);
    if (b >= 0 && b < 16) savedBiomeIdx = static_cast<int8_t>(b);
  }
}

void persistSharedCfg(const String& cfg) {
  if (!cfg.startsWith("{") || !cfg.endsWith("}") || cfg.length() >= 500) return;
  if (cfg == savedCfgJson) return;
  savedCfgJson = cfg;
  parseD0FromCfg(savedCfgJson);
  if (activeSlotCount() < 2) {
    dirtyCfgSave = false;
    File cf = LittleFS.open("/cfg.txt", "w");
    if (cf) {
      cf.print(savedCfgJson);
      cf.close();
    }
  } else {
    dirtyCfgSave = true;
  }
}

void sendReliableWeather(int dstIdx, int8_t w) {
  if (dstIdx < 0 || dstIdx > 1 || !mpSlots[dstIdx].active || w < 0 || w > 4) return;
  char wbuf[36];
  snprintf(wbuf, sizeof(wbuf), "{\"t\":\"weather\",\"w\":%d}", static_cast<int>(w));
  if (!wsSendFrame(mpSlots[dstIdx].sock, 0x1, wbuf, strlen(wbuf), true)) {
    mpSlots[dstIdx].hasPendingW = true;
    mpSlots[dstIdx].pendingW = w;
  } else {
    mpSlots[dstIdx].hasPendingW = false;
  }
}

void sendReliableBiome(int dstIdx, int8_t b) {
  if (dstIdx < 0 || dstIdx > 1 || !mpSlots[dstIdx].active || b < 0 || b >= 16) return;
  char bbuf[36];
  snprintf(bbuf, sizeof(bbuf), "{\"t\":\"biome\",\"b\":%d}", static_cast<int>(b));
  if (!wsSendFrame(mpSlots[dstIdx].sock, 0x1, bbuf, strlen(bbuf), true)) {
    mpSlots[dstIdx].hasPendingB = true;
    mpSlots[dstIdx].pendingB = b;
  } else {
    mpSlots[dstIdx].hasPendingB = false;
  }
}

void sendReliableCfg(int dstIdx, const char* msg, size_t len) {
  if (dstIdx < 0 || dstIdx > 1 || !mpSlots[dstIdx].active || len == 0 || len > 520) return;
  if (!wsSendFrame(mpSlots[dstIdx].sock, 0x1, msg, len, true)) {
    mpSlots[dstIdx].pendingCfg = "";
    mpSlots[dstIdx].pendingCfg.reserve(len + 1);
    for (size_t i = 0; i < len; i++) mpSlots[dstIdx].pendingCfg += msg[i];
  } else {
    mpSlots[dstIdx].pendingCfg = "";
  }
}

String extractJsonField(const String& json, const char* key) {
  String pat = String("\"") + key + "\":\"";
  int p = json.indexOf(pat);
  if (p < 0) return "";
  p += pat.length();
  int e = json.indexOf('"', p);
  if (e < 0) return "";
  return json.substring(p, e);
}

void handleWsPayload(int idx, const char* msg, size_t len) {
  uint32_t now = millis();
  mpSlots[idx].lastSeenMs = now;
  mpSlots[idx].txFails = 0;
  lastActivityMs = now;
  pendingRenderDrop = false;
  if (cpuMhz != 160) setCpuMhz(160);
  if (len == 0) return;

  // Fast-path non-blocking telemetry relay: S,<x>,<y>,<z>,...
  if (len >= 2 && msg[0] == 'S' && msg[1] == ',') {
    int other = 1 - idx;
    if (mpSlots[other].active && mpSlots[other].role != "") {
      if (!wsSendFrame(mpSlots[other].sock, 0x1, msg, len, true)) {
        if (mpSlots[other].txFails < 255) mpSlots[other].txFails++;
        if (!mpSlots[other].sock.connected() ||
            (mpSlots[other].txFails >= 8 && (now - mpSlots[other].lastSeenMs > 2200)) ||
            mpSlots[other].txFails >= 24) {
          Serial.printf("MP P%d TX stalled, dropping\n", other + 1);
          dropSlot(other);
        }
      } else {
        mpSlots[other].txFails = 0;
      }
    }
    return;
  }

  // Fast-path non-blocking RTT ping echo: Q,<ms>
  if (len >= 2 && msg[0] == 'Q' && msg[1] == ',') {
    wsSendFrame(mpSlots[idx].sock, 0x1, msg, len, true);
    return;
  }

  // Tiny keepalive ping from browser
  if (len == 1 && msg[0] == 'P') return;

  String s;
  s.reserve(len + 1);
  for (size_t i = 0; i < len; i++) s += msg[i];

  String typ = extractJsonField(s, "t");
  if (typ == "role") {
    String role = extractJsonField(s, "role");
    if (idx == 1 && (role == "drive" || role == "pass")) {
      mpSlots[1].role = role;
      sendPeerState(0);
      sendPeerState(1);
      if (role == "pass" && lastMusJson.length() > 0) {
        wsSendStr(mpSlots[1].sock, lastMusJson);
      }
      Serial.printf("MP P2 selected role: %s\n", role.c_str());
    }
  } else if (typ == "weather") {
    int wp = s.indexOf("\"w\":");
    if (wp >= 0) {
      long w = strtol(s.c_str() + wp + 4, nullptr, 10);
      if (w >= 0 && w <= 4) {
        savedWeatherIdx = static_cast<int8_t>(w);
        int cwi = savedCfgJson.indexOf("\"weatherIdx\":");
        if (cwi >= 0) {
          int ce = cwi + 13;
          while (ce < static_cast<int>(savedCfgJson.length()) && savedCfgJson[ce] >= '0' && savedCfgJson[ce] <= '9') ce++;
          savedCfgJson = savedCfgJson.substring(0, cwi + 13) + String(savedWeatherIdx) + savedCfgJson.substring(ce);
          dirtyCfgSave = true;
        }
        sendReliableWeather(1 - idx, savedWeatherIdx);
      }
    }
  } else if (typ == "biome") {
    int bp = s.indexOf("\"b\":");
    if (bp >= 0) {
      long b = strtol(s.c_str() + bp + 4, nullptr, 10);
      if (b >= 0 && b < 16) {
        savedBiomeIdx = static_cast<int8_t>(b);
        int cbi = savedCfgJson.indexOf("\"biomeIdx\":");
        if (cbi >= 0) {
          int ce = cbi + 11;
          while (ce < static_cast<int>(savedCfgJson.length()) && savedCfgJson[ce] >= '0' && savedCfgJson[ce] <= '9') ce++;
          savedCfgJson = savedCfgJson.substring(0, cbi + 11) + String(savedBiomeIdx) + savedCfgJson.substring(ce);
          dirtyCfgSave = true;
        }
        sendReliableBiome(1 - idx, savedBiomeIdx);
      }
    }
  } else if (typ == "cfg") {
    int dp = s.indexOf("\"d\":");
    if (dp >= 0) {
      int ob = s.indexOf('{', dp);
      if (ob > dp) {
        int depth = 0, innerEnd = -1;
        bool inStr = false;
        for (int k = ob; k < static_cast<int>(s.length()); k++) {
          char ch = s[k];
          if (ch == '"' && (k == 0 || s[k - 1] != '\\')) inStr = !inStr;
          if (!inStr) {
            if (ch == '{') depth++;
            else if (ch == '}' && --depth == 0) { innerEnd = k; break; }
          }
        }
        if (innerEnd > ob) {
          String inner = s.substring(ob, innerEnd + 1);
          persistSharedCfg(inner);
          sendReliableCfg(1 - idx, msg, len);
        }
      }
    }
  } else if (typ == "mus") {
    if (s.length() < 240) lastMusJson = s;
    int other = 1 - idx;
    if (mpSlots[other].active) wsSendFrame(mpSlots[other].sock, 0x1, msg, len);
  }
}

void acceptWsClient() {
  WiFiClient inc = wsServer.accept();
  if (!inc) return;
  inc.setNoDelay(true);

  String reqLine;
  String wsKey;
  uint32_t t0 = millis();
  while (inc.connected() && (millis() - t0 < 8)) {
    if (!inc.available()) {
      yield();
      continue;
    }
    String line = inc.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) break;
    if (reqLine.length() == 0) reqLine = line;
    if (line.startsWith("Sec-WebSocket-Key:") || line.startsWith("sec-websocket-key:")) {
      wsKey = line.substring(18);
      wsKey.trim();
    }
  }

  if (wsKey.length() == 0) {
    inc.stop();
    return;
  }

  String cid;
  int cp = reqLine.indexOf("cid=");
  if (cp >= 0) {
    cp += 4;
    int ce = cp;
    while (ce < static_cast<int>(reqLine.length()) &&
           reqLine[ce] != ' ' && reqLine[ce] != '&' && reqLine[ce] != '\r') {
      ce++;
    }
    cid = reqLine.substring(cp, ce);
  }

  uint8_t hash[20];
  sha1(wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", hash);
  char acceptB64[32];
  b64Enc20(hash, acceptB64);

  inc.print(F("HTTP/1.1 101 Switching Protocols\r\n"
              "Upgrade: websocket\r\n"
              "Connection: Upgrade\r\n"
              "Sec-WebSocket-Accept: "));
  inc.print(acceptB64);
  inc.print(F("\r\n\r\n"));

  // Prune any dead or silent sockets before checking capacity
  uint32_t now = millis();
  for (int i = 0; i < 2; i++) {
    if (mpSlots[i].active && (!mpSlots[i].sock.connected() || (now - mpSlots[i].lastSeenMs > MP_TIMEOUT_MS))) {
      dropSlot(i);
    }
  }

  int target = -1;
  if (cid.length() > 0) {
    for (int i = 0; i < 2; i++) {
      if (mpSlots[i].active && mpSlots[i].cid == cid) {
        target = i;
        break;
      }
    }
  }
  if (target < 0) {
    for (int i = 0; i < 2; i++) {
      if (!mpSlots[i].active) {
        target = i;
        break;
      }
    }
  }

  if (target < 0) {
    // Enforce strict 2-player maximum: notify 3rd client "Not Available" and disconnect
    static const char* FULL_JSON = "{\"t\":\"full\",\"msg\":\"Not Available: 2 Players Already Connected\"}";
    wsSendFrame(inc, 0x1, FULL_JSON, strlen(FULL_JSON), true);
    wsSendFrame(inc, 0x8, "", 0, true);
    inc.stop(2);
    Serial.println(F("MP rejected 3rd client (Room Full 2/2)"));
    return;
  }

  bool isReconnect = mpSlots[target].active;
  if (mpSlots[target].sock) mpSlots[target].sock.stop();
  mpSlots[target].sock = inc;
  mpSlots[target].cid = cid.length() ? cid : String(millis());
  if (!isReconnect) mpSlots[target].role = (target == 0) ? "host" : "";
  mpSlots[target].active = true;
  mpSlots[target].txFails = 0;
  mpSlots[target].lastSeenMs = now;
  mpSlots[target].rxLen = 0;
  mpSlots[target].hasLatestBin = false;
  mpSlots[target].latestBinLen = 0;
  mpSlots[target].hasPendingW = false;
  mpSlots[target].pendingW = -1;
  mpSlots[target].hasPendingB = false;
  mpSlots[target].pendingB = -1;
  mpSlots[target].pendingCfg = "";
  int initAv = mpSlots[target].sock.availableForWrite();
  mpSlots[target].maxAvW = initAv > 0 ? static_cast<uint16_t>(initAv) : 0;

  markActivity(false);
  sendWelcomeTo(target);
  sendPeerState(1 - target);
  Serial.printf("MP client joined P%d (active=%u, cpu=%uMHz)\n", target + 1, activeSlotCount(), cpuMhz);
}

void flushLatestBin(int idx) {
  MpSlot& sl = mpSlots[idx];
  if (!sl.active) return;
  if (sl.pendingCfg.length() > 0) {
    if (wsSendFrame(sl.sock, 0x1, sl.pendingCfg.c_str(), sl.pendingCfg.length(), true)) {
      sl.pendingCfg = "";
    }
  }
  if (sl.hasPendingW && sl.pendingW >= 0) {
    char wbuf[36];
    snprintf(wbuf, sizeof(wbuf), "{\"t\":\"weather\",\"w\":%d}", static_cast<int>(sl.pendingW));
    if (wsSendFrame(sl.sock, 0x1, wbuf, strlen(wbuf), true)) {
      sl.hasPendingW = false;
    }
  }
  if (sl.hasPendingB && sl.pendingB >= 0) {
    char bbuf[36];
    snprintf(bbuf, sizeof(bbuf), "{\"t\":\"biome\",\"b\":%d}", static_cast<int>(sl.pendingB));
    if (wsSendFrame(sl.sock, 0x1, bbuf, strlen(bbuf), true)) {
      sl.hasPendingB = false;
    }
  }
  if (!sl.hasLatestBin || sl.latestBinLen == 0) return;
  int avW = sl.sock.availableForWrite();
  if (avW > static_cast<int>(sl.maxAvW)) sl.maxAvW = static_cast<uint16_t>(avW);
  int need = static_cast<int>(sl.latestBinLen) + 4;
  int minIdleAv = (sl.maxAvW > 192) ? static_cast<int>(sl.maxAvW) - 160 : need;
  if (minIdleAv < need) minIdleAv = need;
  if (avW < minIdleAv) return;
  if (wsSendFrame(sl.sock, 0x2, reinterpret_cast<const char*>(sl.latestBin), sl.latestBinLen, true)) {
    sl.hasLatestBin = false;
    sl.latestBinLen = 0;
    sl.txFails = 0;
  }
}

void handleWsBinary(int idx, const uint8_t* msg, size_t len) {
  uint32_t now = millis();
  mpSlots[idx].lastSeenMs = now;
  mpSlots[idx].txFails = 0;
  lastActivityMs = now;
  lastMpTrafficMs = now;
  pendingRenderDrop = false;
  if (cpuMhz != 160) setCpuMhz(160);
  if (len == 0) return;

  uint8_t typ = msg[0];
  // 0x02: Binary RTT Ping-Pong echo (zero allocation, untouched)
  if (typ == 0x02) {
    wsSendFrame(mpSlots[idx].sock, 0x2, reinterpret_cast<const char*>(msg), len, true);
    return;
  }

  // 0x01: State snapshot, 0x03: Passenger look — forward untouched, latest-wins (never queue old positions)
  if (typ == 0x01 || typ == 0x03) {
    int other = 1 - idx;
    MpSlot& dst = mpSlots[other];
    if (!dst.active || dst.role == "") return;
    if (!dst.sock.connected()) {
      dropSlot(other);
      return;
    }
    int avW = dst.sock.availableForWrite();
    if (avW > static_cast<int>(dst.maxAvW)) dst.maxAvW = static_cast<uint16_t>(avW);
    int need = static_cast<int>(len) + 4;
    int minIdleAv = (dst.maxAvW > 192) ? static_cast<int>(dst.maxAvW) - 160 : need;
    if (minIdleAv < need) minIdleAv = need;

    if (!dst.hasLatestBin && avW >= minIdleAv) {
      if (wsSendFrame(dst.sock, 0x2, reinterpret_cast<const char*>(msg), len, true)) {
        dst.txFails = 0;
        return;
      }
    }
    // Send buffer busy: drop any older unsent packet and keep ONLY the latest
    if (typ == 0x01 && len <= sizeof(dst.latestBin)) {
      memcpy(dst.latestBin, msg, len);
      dst.latestBinLen = static_cast<uint8_t>(len);
      dst.hasLatestBin = true;
    }
    if (avW < need) {
      if (dst.txFails < 255) dst.txFails++;
      if ((dst.txFails >= 12 && (now - dst.lastSeenMs > 2500)) || dst.txFails >= 40) {
        dropSlot(other);
      }
    }
  }
}

void readWsSlot(int idx) {
  MpSlot& sl = mpSlots[idx];
  if (!sl.active) return;

  if (!sl.sock.connected() || (millis() - sl.lastSeenMs > MP_TIMEOUT_MS)) {
    Serial.printf("MP P%d disconnected\n", idx + 1);
    dropSlot(idx);
    return;
  }

  flushLatestBin(idx);

  for (int pass = 0; pass < 4 && sl.active; pass++) {
    int av = sl.sock.available();
    if (av <= 0 && sl.rxLen < 2) break;
    if (av > 0 && sl.rxLen < sizeof(sl.rx)) {
      int room = static_cast<int>(sizeof(sl.rx)) - static_cast<int>(sl.rxLen);
      int toRead = av < room ? av : room;
      int got = sl.sock.read(sl.rx + sl.rxLen, static_cast<size_t>(toRead));
      if (got > 0) sl.rxLen += static_cast<uint16_t>(got);
    }
    if (sl.rxLen < 2) break;

    uint16_t processedBefore = sl.rxLen;
    while (sl.rxLen >= 2 && sl.active) {
      uint8_t op = sl.rx[0] & 0x0F;
      uint8_t b1 = sl.rx[1];
      bool masked = (b1 & 0x80) != 0;
      uint16_t payLen = b1 & 0x7F;
      uint16_t hdrLen = 2;

      if (payLen == 126) {
        if (sl.rxLen < 4) break;
        payLen = (static_cast<uint16_t>(sl.rx[2]) << 8) | sl.rx[3];
        hdrLen = 4;
      } else if (payLen == 127) {
        dropSlot(idx);
        return;
      }

      if (payLen > 520) {
        dropSlot(idx);
        return;
      }

      uint16_t tot = hdrLen + (masked ? 4 : 0) + payLen;
      if (sl.rxLen < tot) break;

      if (masked) {
        const uint8_t* m = sl.rx + hdrLen;
        uint8_t* p = sl.rx + hdrLen + 4;
        for (uint16_t i = 0; i < payLen; i++) p[i] ^= m[i & 3];
      }

      const char* payPtr = reinterpret_cast<const char*>(sl.rx + hdrLen + (masked ? 4 : 0));
      if (op == 0x8) {
        dropSlot(idx);
        return;
      } else if (op == 0x9) {
        wsSendFrame(sl.sock, 0xA, payPtr, payLen, true);
        sl.lastSeenMs = millis();
      } else if (op == 0x2) {
        handleWsBinary(idx, reinterpret_cast<const uint8_t*>(payPtr), payLen);
        if (!sl.active) return;
      } else if (op == 0x1 || op == 0x0) {
        handleWsPayload(idx, payPtr, payLen);
        if (!sl.active) return;
      }

      if (tot < sl.rxLen) {
        memmove(sl.rx, sl.rx + tot, sl.rxLen - tot);
      }
      sl.rxLen -= tot;
    }
    if (sl.rxLen == processedBefore && av <= 0) break;
  }
  flushLatestBin(idx);
}

void handleMpWs() {
  acceptWsClient();
  for (int i = 0; i < 2; i++) readWsSlot(i);
}

void loadSavedState() {
  EEPROM.begin(64);
  SaveData tmp;
  EEPROM.get(0, tmp);
  if (tmp.magic == SAVE_MAGIC && isfinite(tmp.totalKm) && tmp.totalKm >= 0.0f && tmp.totalKm < 1e7f) {
    savedState = tmp;
    lastCommittedKm = tmp.totalKm;
  } else {
    savedState.magic = SAVE_MAGIC;
    savedState.totalKm = 0.0f;
    EEPROM.put(0, savedState);
    EEPROM.commit();
  }
}

void initFs() {
  if (!LittleFS.begin()) {
    Serial.println(F("Formatting LittleFS (3MB)..."));
    LittleFS.format();
    LittleFS.begin();
  }
  if (!LittleFS.exists("/m")) LittleFS.mkdir("/m");

  if (LittleFS.exists("/cfg.txt")) {
    File cf = LittleFS.open("/cfg.txt", "r");
    if (cf) {
      String txt = cf.readString();
      txt.trim();
      if (txt.startsWith("{") && txt.endsWith("}") && txt.length() < 500) {
        savedCfgJson = txt;
        parseD0FromCfg(savedCfgJson);
      }
      cf.close();
    }
  }

  FSInfo info;
  LittleFS.info(info);
  Serial.printf("LittleFS ready: used=%u B / total=%u B | d0Pulse=%ums\n",
                static_cast<unsigned>(info.usedBytes), static_cast<unsigned>(info.totalBytes), d0PulseMs);
}

uint32_t nextTrackId() {
  uint32_t maxId = 0;
  Dir dir = LittleFS.openDir("/m");
  while (dir.next()) {
    String fn = dir.fileName();
    if (fn.startsWith("t_") && fn.endsWith(".mp3")) {
      uint32_t id = static_cast<uint32_t>(strtoul(fn.c_str() + 2, nullptr, 10));
      if (id > maxId) maxId = id;
    }
  }
  return maxId + 1;
}

String sanitizeName(const String& raw) {
  int slash = raw.lastIndexOf('/');
  int bslash = raw.lastIndexOf('\\');
  int cut = slash > bslash ? slash : bslash;
  String name = cut >= 0 ? raw.substring(cut + 1) : raw;
  String clean;
  clean.reserve(72);
  for (size_t i = 0; i < name.length() && clean.length() < 72; i++) {
    char c = name[i];
    if (c >= 32 && c <= 126 && c != '"' && c != '\\') clean += c;
  }
  if (clean.length() == 0) clean = "Track.mp3";
  return clean;
}

void appendJsonEscaped(String& dst, const String& s) {
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') dst += '\\';
    if (static_cast<uint8_t>(c) >= 32) dst += c;
  }
}

void serveGame() {
  markActivity(true);
  digitalWrite(LED_BUILTIN, LOW);
  server.sendHeader("Content-Encoding", "gzip");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Connection", "close");
  server.setContentLength(GAME_HTML_GZ_LEN);
  server.send(200, "text/html; charset=utf-8", "");
  startHttpStream(server.client(), true, 0, File(), GAME_HTML_GZ_LEN);
  digitalWrite(LED_BUILTIN, HIGH);
}

void handlePortalRedirect() {
  markActivity(false);
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.sendHeader("Connection", "close");
  server.send(302, "text/plain", "");
}

void handleNoContent() {
  server.sendHeader("Connection", "close");
  server.send(204, "text/plain", "");
}

void handleApiInfo() {
  markActivity(pendingRenderDrop);
  String out;
  out.reserve(340 + savedCfgJson.length());
  char buf[240];
  snprintf(
      buf, sizeof(buf),
      "{\"ssid\":\"%s\",\"ip\":\"192.168.4.1\",\"chip\":\"%06X\",\"heap\":%u,\"clients\":%u,\"mp\":%u,\"mp3rev\":%lu,\"km\":%.2f,\"gz\":%u,\"m\":%u,\"cpu\":%u,\"d0\":%u,\"cfg\":",
      AP_SSID, ESP.getChipId(), ESP.getFreeHeap(), WiFi.softAPgetStationNum(),
      activeSlotCount(), static_cast<unsigned long>(mp3Rev),
      savedState.totalKm, static_cast<unsigned>(GAME_HTML_GZ_LEN), stableMask, cpuMhz, d0PulseMs);
  out += buf;
  out += savedCfgJson;
  out += '}';
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", out);
}

void handleApiCfgGet() {
  markActivity(false);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", savedCfgJson);
}

void handleApiCfgPost() {
  markActivity(false);
  if (server.hasArg("d")) {
    String body = server.arg("d");
    body.trim();
    if (body.startsWith("{") && body.endsWith("}") && body.length() < 500) {
      persistSharedCfg(body);
      // Relay HTTP-saved shared settings to active peers as well
      String wsMsg = String("{\"t\":\"cfg\",\"d\":") + savedCfgJson + "}";
      for (int i = 0; i < 2; i++) {
        if (mpSlots[i].active) wsSendStr(mpSlots[i].sock, wsMsg);
      }
    }
  }
  if (server.hasArg("d0")) {
    long v = server.arg("d0").toInt();
    if (v >= 10 && v <= 200) d0PulseMs = static_cast<uint16_t>(v);
  }
  server.send(200, "application/json", "{\"ok\":true}");
}

void handleApiIn() {
  markActivity(false);
  char buf[40];
  snprintf(buf, sizeof(buf), "{\"m\":%u}", stableMask);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", buf);
}

void handleApiSave() {
  markActivity(false);
  if (server.hasArg("km")) {
    float km = server.arg("km").toFloat();
    if (isfinite(km) && km >= 0.0f && km < 1e7f) {
      if (km > savedState.totalKm) savedState.totalKm = km;
      if (fabsf(savedState.totalKm - lastCommittedKm) >= 0.50f) {
        dirtyKmSave = true;
        flushDeferredKm(false);
      }
    }
  }
  server.send(200, "application/json", "{\"ok\":true}");
}

void handleMp3List() {
  markActivity(pendingRenderDrop);
  FSInfo info;
  LittleFS.info(info);

  String json;
  json.reserve(1024);
  uint32_t ids[128];
  size_t sizes[128];
  int count = 0;

  Dir dir = LittleFS.openDir("/m");
  while (dir.next() && count < 128) {
    String fn = dir.fileName();
    if (fn.startsWith("t_") && fn.endsWith(".mp3")) {
      ids[count] = static_cast<uint32_t>(strtoul(fn.c_str() + 2, nullptr, 10));
      sizes[count] = dir.fileSize();
      count++;
    }
  }
  for (int i = 0; i < count - 1; i++) {
    for (int j = i + 1; j < count; j++) {
      if (ids[j] < ids[i]) {
        uint32_t ti = ids[i]; ids[i] = ids[j]; ids[j] = ti;
        size_t ts = sizes[i]; sizes[i] = sizes[j]; sizes[j] = ts;
      }
    }
  }

  size_t freeB = info.totalBytes > info.usedBytes ? (info.totalBytes - info.usedBytes) : 0;
  json += "{\"total\":";
  json += String(static_cast<unsigned long>(info.totalBytes));
  json += ",\"used\":";
  json += String(static_cast<unsigned long>(info.usedBytes));
  json += ",\"free\":";
  json += String(static_cast<unsigned long>(freeB));
  json += ",\"cpu\":";
  json += String(cpuMhz);
  json += ",\"rev\":";
  json += String(static_cast<unsigned long>(mp3Rev));
  json += ",\"tracks\":[";

  for (int i = 0; i < count; i++) {
    if (i > 0) json += ',';
    String metaPath = "/m/t_" + String(ids[i]) + ".txt";
    String tname = "Track " + String(ids[i]);
    File mf = LittleFS.open(metaPath, "r");
    if (mf) {
      tname = mf.readString();
      tname.trim();
      mf.close();
    }
    json += "{\"id\":";
    json += String(ids[i]);
    json += ",\"size\":";
    json += String(static_cast<unsigned long>(sizes[i]));
    json += ",\"name\":\"";
    appendJsonEscaped(json, tname);
    json += "\"}";
  }
  json += "]}";
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", json);
}

void handleMp3UploadChunk() {
  HTTPUpload& up = server.upload();
  if (up.status == UPLOAD_FILE_START) {
    markActivity(false);
    busyTransfer = true;
    uploadingNow = true;
    digitalWrite(PIN_LED_D8, HIGH);

    if (upFile) upFile.close();
    upOk = false;
    upOverflow = false;
    upBytes = 0;
    upOrigName = sanitizeName(up.filename);

    FSInfo info;
    LittleFS.info(info);
    size_t reserve = 16384;
    upFreeBudget = (info.totalBytes > info.usedBytes + reserve)
                       ? (info.totalBytes - info.usedBytes - reserve)
                       : 0;
    if (upFreeBudget < 2048) {
      upOverflow = true;
      return;
    }

    upId = nextTrackId();
    upPath = "/m/t_" + String(upId) + ".mp3";
    upFile = LittleFS.open(upPath, "w");
    upOk = static_cast<bool>(upFile);
  } else if (up.status == UPLOAD_FILE_WRITE) {
    markActivity(false);
    digitalWrite(PIN_LED_D8, ((millis() / 85) & 1) ? HIGH : LOW);
    handleMpWs();
    yield();
    if (!upOk || upOverflow) return;
    if (upBytes + up.currentSize > upFreeBudget) {
      upOverflow = true;
      upFile.close();
      LittleFS.remove(upPath);
      return;
    }
    size_t w = upFile.write(up.buf, up.currentSize);
    if (w != up.currentSize) {
      upOverflow = true;
      upFile.close();
      LittleFS.remove(upPath);
      return;
    }
    upBytes += w;
  } else if (up.status == UPLOAD_FILE_END) {
    busyTransfer = false;
    uploadingNow = false;
    digitalWrite(PIN_LED_D8, LOW);
    if (upFile) upFile.close();
    if (upOk && !upOverflow && upBytes > 0) {
      String metaPath = "/m/t_" + String(upId) + ".txt";
      File mf = LittleFS.open(metaPath, "w");
      if (mf) {
        mf.print(upOrigName);
        mf.close();
      }
      mp3Rev++;
    } else {
      if (upPath.length()) LittleFS.remove(upPath);
    }
  } else if (up.status == UPLOAD_FILE_ABORTED) {
    busyTransfer = false;
    uploadingNow = false;
    digitalWrite(PIN_LED_D8, LOW);
    if (upFile) upFile.close();
    if (upPath.length()) LittleFS.remove(upPath);
    upOk = false;
  }
}

void handleMp3UploadDone() {
  busyTransfer = false;
  uploadingNow = false;
  digitalWrite(PIN_LED_D8, LOW);
  FSInfo info;
  LittleFS.info(info);
  size_t freeB = info.totalBytes > info.usedBytes ? (info.totalBytes - info.usedBytes) : 0;
  if (upOverflow) {
    char msg[128];
    snprintf(msg, sizeof(msg), "{\"ok\":false,\"err\":\"Storage full (%u B free)\",\"free\":%u}",
             static_cast<unsigned>(freeB), static_cast<unsigned>(freeB));
    server.send(413, "application/json", msg);
    return;
  }
  if (!upOk || upBytes == 0) {
    server.send(400, "application/json", "{\"ok\":false,\"err\":\"Upload failed\"}");
    return;
  }
  broadcastMp3Sync();
  char msg[160];
  snprintf(msg, sizeof(msg),
           "{\"ok\":true,\"id\":%u,\"size\":%u,\"used\":%u,\"total\":%u,\"free\":%u}",
           upId, static_cast<unsigned>(upBytes), static_cast<unsigned>(info.usedBytes),
           static_cast<unsigned>(info.totalBytes), static_cast<unsigned>(freeB));
  server.send(200, "application/json", msg);
}

void handleMp3Delete() {
  markActivity(false);
  uint32_t id = static_cast<uint32_t>(strtoul(server.arg("id").c_str(), nullptr, 10));
  if (id == 0) {
    server.send(400, "application/json", "{\"ok\":false}");
    return;
  }
  LittleFS.remove("/m/t_" + String(id) + ".mp3");
  LittleFS.remove("/m/t_" + String(id) + ".txt");
  mp3Rev++;
  broadcastMp3Sync();
  server.send(200, "application/json", "{\"ok\":true}");
}

void handleMp3Clear() {
  markActivity(false);
  Dir dir = LittleFS.openDir("/m");
  uint32_t ids[128];
  int cnt = 0;
  while (dir.next() && cnt < 128) {
    String fn = dir.fileName();
    if (fn.startsWith("t_") && fn.endsWith(".mp3")) {
      ids[cnt++] = static_cast<uint32_t>(strtoul(fn.c_str() + 2, nullptr, 10));
    }
  }
  for (int i = 0; i < cnt; i++) {
    LittleFS.remove("/m/t_" + String(ids[i]) + ".mp3");
    LittleFS.remove("/m/t_" + String(ids[i]) + ".txt");
    yield();
  }
  mp3Rev++;
  lastMusJson = "";
  broadcastMp3Sync();
  server.send(200, "application/json", "{\"ok\":true}");
}

void handleMp3Play() {
  markActivity(false);
  uint32_t id = static_cast<uint32_t>(strtoul(server.arg("id").c_str(), nullptr, 10));
  String path = "/m/t_" + String(id) + ".mp3";
  File f = LittleFS.open(path, "r");
  if (!f) {
    server.send(404, "text/plain", "Track not found");
    return;
  }

  size_t total = f.size();
  if (total == 0) {
    f.close();
    server.send(404, "text/plain", "Empty track");
    return;
  }

  size_t start = 0;
  size_t end = total - 1;
  bool isPartial = false;
  String rng = server.header("Range");
  if (rng.startsWith("bytes=")) {
    isPartial = true;
    int dash = rng.indexOf('-', 6);
    if (dash > 6) {
      start = static_cast<size_t>(strtoul(rng.substring(6, dash).c_str(), nullptr, 10));
      if (dash + 1 < static_cast<int>(rng.length())) {
        size_t reqEnd = static_cast<size_t>(strtoul(rng.substring(dash + 1).c_str(), nullptr, 10));
        if (reqEnd >= start && reqEnd < total) end = reqEnd;
      }
    }
  }
  if (start >= total) {
    f.close();
    server.sendHeader("Content-Range", "bytes */" + String(static_cast<unsigned long>(total)));
    server.send(416, "text/plain", "Range Not Satisfiable");
    return;
  }

  size_t remaining = end - start + 1;
  server.sendHeader("Accept-Ranges", "bytes");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Connection", "close");
  if (isPartial) {
    server.sendHeader(
        "Content-Range",
        "bytes " + String(static_cast<unsigned long>(start)) + "-" +
            String(static_cast<unsigned long>(end)) + "/" +
            String(static_cast<unsigned long>(total)));
    server.setContentLength(remaining);
    server.send(206, "audio/mpeg", "");
  } else {
    server.setContentLength(total);
    server.send(200, "audio/mpeg", "");
  }

  f.seek(start, SeekSet);
  startHttpStream(server.client(), false, 0, f, remaining);
}

void handleNotFound() {
  if (server.hostHeader() != "192.168.4.1") {
    handlePortalRedirect();
    return;
  }
  server.sendHeader("Connection", "close");
  server.send(404, "text/plain", "Not found");
}

uint8_t pickBestApChannel() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  int n = WiFi.scanNetworks(false, true);
  static const uint8_t CANDS[3] = {1, 6, 11};
  int32_t scores[3] = {0, 0, 0};
  for (int i = 0; i < n; i++) {
    int ch = WiFi.channel(i);
    int rssi = WiFi.RSSI(i);
    int32_t strength = rssi > -100 ? (100 + rssi) : 1;
    for (int c = 0; c < 3; c++) {
      int dist = abs(ch - static_cast<int>(CANDS[c]));
      if (dist <= 4) scores[c] += strength * (5 - dist);
    }
  }
  WiFi.scanDelete();
  int best = 0;
  for (int c = 1; c < 3; c++) {
    if (scores[c] < scores[best]) best = c;
  }
  Serial.printf("Wi-Fi scan (%d APs): ch1=%ld ch6=%ld ch11=%ld -> picked ch%u\n",
                n, static_cast<long>(scores[0]), static_cast<long>(scores[1]),
                static_cast<long>(scores[2]), CANDS[best]);
  return CANDS[best];
}
}  // namespace

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  pinMode(PIN_LED_D0, OUTPUT);
  digitalWrite(PIN_LED_D0, LOW);
  pinMode(PIN_LED_D8, OUTPUT);
  digitalWrite(PIN_LED_D8, LOW);

  system_update_cpu_freq(160);
  cpuMhz = 160;

  pinMode(PIN_W, INPUT_PULLUP);
  pinMode(PIN_A, INPUT_PULLUP);
  pinMode(PIN_D, INPUT_PULLUP);
  prevStableMask = stableMask = rawMask = readButtonsMask();

  Serial.begin(115200);
  delay(100);
  Serial.println();
  Serial.println(F("=== SlowRoads ESP8266 NodeMCU 12E (3MB LittleFS + MP3 + 2P WS + LEDs) ==="));

  loadSavedState();
  initFs();

  WiFi.persistent(false);
  apChannel = pickBestApChannel();
  WiFi.mode(WIFI_AP);
  WiFi.setPhyMode(WIFI_PHY_MODE_11N);
  WiFi.setOutputPower(20.5f);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.softAPConfig(AP_IP, AP_IP, AP_NETMASK);
  bool apOk = WiFi.softAP(AP_SSID, AP_PASS, apChannel, 0, 4);

  dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
  dnsServer.start(DNS_PORT, "*", AP_IP);

  server.collectHeaders("Range");
  server.on("/", HTTP_GET, serveGame);
  server.on("/index.html", HTTP_GET, serveGame);
  server.on("/favicon.ico", HTTP_GET, handleNoContent);
  server.on("/apple-touch-icon.png", HTTP_GET, handleNoContent);
  server.on("/robots.txt", HTTP_GET, handleNoContent);
  server.on("/api/info", HTTP_GET, handleApiInfo);
  server.on("/api/cfg", HTTP_GET, handleApiCfgGet);
  server.on("/api/cfg", HTTP_POST, handleApiCfgPost);
  server.on("/api/in", HTTP_GET, handleApiIn);
  server.on("/api/save", HTTP_POST, handleApiSave);

  server.on("/api/mp3/list", HTTP_GET, handleMp3List);
  server.on("/api/mp3/play", HTTP_GET, handleMp3Play);
  server.on("/api/mp3/delete", HTTP_POST, handleMp3Delete);
  server.on("/api/mp3/clear", HTTP_POST, handleMp3Clear);
  server.on("/api/mp3/upload", HTTP_POST, handleMp3UploadDone, handleMp3UploadChunk);

  server.on("/generate_204", HTTP_GET, handlePortalRedirect);
  server.on("/gen_204", HTTP_GET, handlePortalRedirect);
  server.on("/hotspot-detect.html", HTTP_GET, handlePortalRedirect);
  server.on("/library/test/success.html", HTTP_GET, handlePortalRedirect);
  server.on("/ncsi.txt", HTTP_GET, handlePortalRedirect);
  server.on("/connecttest.txt", HTTP_GET, handlePortalRedirect);
  server.on("/fwlink", HTTP_GET, handlePortalRedirect);
  server.on("/redirect", HTTP_GET, handlePortalRedirect);
  server.onNotFound(handleNotFound);

  server.begin();
  hwServer.begin();
  hwServer.setNoDelay(true);
  wsServer.begin();
  wsServer.setNoDelay(true);

  lastActivityMs = millis();

  Serial.printf("AP Started: %s | Ch: %u | WPA2 Pass: %s (%s)\n", AP_SSID, apChannel, AP_PASS, apOk ? "OK" : "FAIL");
  Serial.print(F("Open in browser: http://"));
  Serial.println(WiFi.softAPIP());
  Serial.printf("Switches: D3=W, D2=A, D1=D | LEDs: D0=%ums pulse, D8=MP3 upload | WS Port: %u\n", d0PulseMs, WS_PORT);
  Serial.printf("Embedded game: %u B (gzip) | Free heap: %u B | CPU: %u MHz\n",
                static_cast<unsigned>(GAME_HTML_GZ_LEN), ESP.getFreeHeap(), cpuMhz);

  digitalWrite(LED_BUILTIN, HIGH);
}

void loop() {
  handleMpWs();
  dnsServer.processNextRequest();
  server.handleClient();
  handleMpWs();
  pumpHttpStreams();
  handleHwSse();
  handleMpWs();

  uint32_t now = millis();
  uint8_t clients = WiFi.softAPgetStationNum();
  uint8_t mpCnt = activeSlotCount();
  if (clients == 0 && mpCnt > 0) {
    for (int i = 0; i < 2; i++) {
      if (mpSlots[i].active) dropSlot(i);
      if (sseClients[i]) sseClients[i].stop();
    }
    mpCnt = 0;
  }
  if (clients != lastClients && (now - lastStatusMs > 500)) {
    lastClients = clients;
    lastStatusMs = now;
    if (clients > 0) markActivity(false);
    Serial.printf("Connected stations: %u | MP players: %u | Free heap: %u B | CPU: %u MHz\n",
                  clients, mpCnt, ESP.getFreeHeap(), cpuMhz);
  }
  flushDeferredKm(false);

  // CPU governor: stay 160 MHz whenever any station or WS client is connected
  if (mpCnt >= 1 || clients >= 1 || activeHttpStreamCount() > 0) {
    if (cpuMhz != 160) setCpuMhz(160);
    lastActivityMs = now;
    pendingRenderDrop = false;
  } else if (!busyTransfer && !uploadingNow && cpuMhz == 160) {
    if (pendingRenderDrop && (now - postRenderAtMs >= RENDER_DROP_MS)) {
      pendingRenderDrop = false;
      setCpuMhz(80);
    } else if (now - lastActivityMs >= IDLE_DROP_MS) {
      setCpuMhz(80);
    }
  }

  uint32_t period = mpCnt >= 2 ? 320 : (clients > 0 ? 700 : 2400);
  if (!ledPulseOn && (now - lastLedMs >= period)) {
    lastLedMs = now;
    ledPulseOn = true;
    ledOffMs = now + 18;
    digitalWrite(LED_BUILTIN, LOW);
  }
  if (ledPulseOn && static_cast<int32_t>(now - ledOffMs) >= 0) {
    ledPulseOn = false;
    digitalWrite(LED_BUILTIN, HIGH);
  }
  yield();
}
