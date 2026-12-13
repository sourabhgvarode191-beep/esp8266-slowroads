#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <DNSServer.h>
#include <EEPROM.h>
#include <LittleFS.h>
#include <math.h>
extern "C" {
#include <user_interface.h>
}
#include "game_html.h"

namespace {
const char* AP_SSID = "SlowRoads-ESP8266";
const IPAddress AP_IP(192, 168, 4, 1);
const IPAddress AP_NETMASK(255, 255, 255, 0);
const uint8_t DNS_PORT = 53;
const uint16_t SSE_PORT = 81;
const uint32_t SAVE_MAGIC = 0x53523832UL; // "SR82"
const uint32_t IDLE_DROP_MS = 180000UL;   // 3 minutes untouched -> 80 MHz
const uint32_t RENDER_DROP_MS = 8000UL;   // Drop to 80 MHz shortly after page render settles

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

DNSServer dnsServer;
ESP8266WebServer server(80);
WiFiServer hwServer(SSE_PORT);
WiFiClient sseClients[2];

SaveData savedState = {SAVE_MAGIC, 0.0f};
float lastCommittedKm = 0.0f;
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

// Dynamic CPU power governor (160 MHz active -> 80 MHz battery saver)
uint8_t cpuMhz = 160;
uint32_t lastActivityMs = 0;
uint32_t postRenderAtMs = 0;
bool pendingRenderDrop = false;
bool busyTransfer = false;

// Saved user settings JSON persisted in /cfg.txt
String savedCfgJson = "{}";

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
  char msg[20];
  int len = snprintf(msg, sizeof(msg), "data: %u\n\n", mask);
  for (int i = 0; i < 2; i++) {
    if (sseClients[i] && sseClients[i].connected()) {
      sseClients[i].write(reinterpret_cast<const uint8_t*>(msg), len);
    } else if (sseClients[i]) {
      sseClients[i].stop();
    }
  }
}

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
    while (incoming.connected() && incoming.available() && (millis() - t0 < 15)) {
      String line = incoming.readStringUntil('\n');
      if (line == "\r" || line.length() == 0) break;
    }
    incoming.print(
        F("HTTP/1.1 200 OK\r\n"
          "Content-Type: text/event-stream\r\n"
          "Cache-Control: no-cache\r\n"
          "Connection: keep-alive\r\n"
          "Access-Control-Allow-Origin: *\r\n\r\n"));
    incoming.printf("data: %u\n\n", stableMask);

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

  if (stableMask != lastPushedMask || (now - lastSseBeatMs) >= 350) {
    lastPushedMask = stableMask;
    lastSseBeatMs = now;
    pushSseMask(stableMask);
  }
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

void parseD0FromCfg(const String& cfg) {
  int idx = cfg.indexOf("\"d0\":");
  if (idx >= 0) {
    long v = strtol(cfg.c_str() + idx + 5, nullptr, 10);
    if (v >= 10 && v <= 200) d0PulseMs = static_cast<uint16_t>(v);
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
      if (txt.startsWith("{") && txt.endsWith("}") && txt.length() < 600) {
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
  server.sendHeader("Vary", "Accept-Encoding");
  server.sendHeader("Cache-Control", "public, max-age=300");
  server.send_P(200, PSTR("text/html; charset=utf-8"), reinterpret_cast<PGM_P>(GAME_HTML_GZ), GAME_HTML_GZ_LEN);
  digitalWrite(LED_BUILTIN, HIGH);
}

void handlePortalRedirect() {
  markActivity(false);
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.send(302, "text/plain", "");
}

void handleApiInfo() {
  markActivity(pendingRenderDrop);
  String out;
  out.reserve(320 + savedCfgJson.length());
  char buf[224];
  snprintf(
      buf, sizeof(buf),
      "{\"ssid\":\"%s\",\"ip\":\"192.168.4.1\",\"chip\":\"%06X\",\"heap\":%u,\"clients\":%u,\"km\":%.2f,\"gz\":%u,\"m\":%u,\"cpu\":%u,\"d0\":%u,\"cfg\":",
      AP_SSID, ESP.getChipId(), ESP.getFreeHeap(), WiFi.softAPgetStationNum(),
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
    if (body.startsWith("{") && body.endsWith("}") && body.length() < 600) {
      savedCfgJson = body;
      parseD0FromCfg(savedCfgJson);
      File cf = LittleFS.open("/cfg.txt", "w");
      if (cf) {
        cf.print(savedCfgJson);
        cf.close();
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
      if (fabsf(savedState.totalKm - lastCommittedKm) >= 0.15f) {
        lastCommittedKm = savedState.totalKm;
        EEPROM.put(0, savedState);
        EEPROM.commit();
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
    size_t reserve = 16384; // Keep 16 KB headroom for LittleFS metadata & /cfg.txt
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
  WiFiClient client = server.client();
  client.setNoDelay(true);
  busyTransfer = true;

  uint8_t buf[1024];
  uint32_t stallStart = 0;
  while (remaining > 0 && client.connected()) {
    size_t toRead = remaining < sizeof(buf) ? remaining : sizeof(buf);
    int n = f.read(buf, toRead);
    if (n <= 0) break;

    size_t sent = 0;
    stallStart = millis();
    while (sent < static_cast<size_t>(n) && client.connected()) {
      size_t w = client.write(buf + sent, static_cast<size_t>(n) - sent);
      if (w > 0) {
        sent += w;
        stallStart = millis();
      } else {
        if (millis() - stallStart > 3500) break;
        handleHwSse();
        dnsServer.processNextRequest();
        yield();
        delay(1);
      }
    }
    if (sent < static_cast<size_t>(n)) break;
    remaining -= sent;
    lastActivityMs = millis();
    handleHwSse();
    yield();
  }

  busyTransfer = false;
  f.close();
}

void handleNotFound() {
  if (server.hostHeader() != "192.168.4.1") {
    handlePortalRedirect();
    return;
  }
  serveGame();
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
  Serial.println(F("=== SlowRoads ESP8266 NodeMCU 12E (3MB LittleFS + MP3 + LEDs + Cfg) ==="));

  loadSavedState();
  initFs();

  WiFi.persistent(false);
  WiFi.mode(WIFI_AP);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.softAPConfig(AP_IP, AP_IP, AP_NETMASK);
  bool apOk = WiFi.softAP(AP_SSID, nullptr, 1, 0, 4);

  dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
  dnsServer.start(DNS_PORT, "*", AP_IP);

  server.collectHeaders("Range");
  server.on("/", HTTP_GET, serveGame);
  server.on("/index.html", HTTP_GET, serveGame);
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

  lastActivityMs = millis();

  Serial.printf("AP Started: %s (%s)\n", AP_SSID, apOk ? "OK" : "FAIL");
  Serial.print(F("Open in browser: http://"));
  Serial.println(WiFi.softAPIP());
  Serial.printf("Switches: D3=W, D2=A, D1=D | LEDs: D0=%ums pulse, D8=MP3 upload\n", d0PulseMs);
  Serial.printf("Embedded game: %u B (gzip) | Free heap: %u B | CPU: %u MHz\n",
                static_cast<unsigned>(GAME_HTML_GZ_LEN), ESP.getFreeHeap(), cpuMhz);

  digitalWrite(LED_BUILTIN, HIGH);
}

void loop() {
  dnsServer.processNextRequest();
  server.handleClient();
  handleHwSse();

  uint32_t now = millis();
  uint8_t clients = WiFi.softAPgetStationNum();
  if (clients != lastClients && (now - lastStatusMs > 500)) {
    lastClients = clients;
    lastStatusMs = now;
    if (clients > 0) markActivity(false);
    Serial.printf("Connected stations: %u | Free heap: %u B | CPU: %u MHz\n",
                  clients, ESP.getFreeHeap(), cpuMhz);
  }

  // Power-saving CPU governor (160 MHz -> 80 MHz after render or 3 min idle)
  if (!busyTransfer && cpuMhz == 160) {
    if (pendingRenderDrop && (now - postRenderAtMs >= RENDER_DROP_MS)) {
      pendingRenderDrop = false;
      setCpuMhz(80);
    } else if (now - lastActivityMs >= IDLE_DROP_MS) {
      setCpuMhz(80);
    }
  }

  uint32_t period = clients > 0 ? 700 : 2400;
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
}
