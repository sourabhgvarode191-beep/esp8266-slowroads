#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <DNSServer.h>
#include <EEPROM.h>
#include <math.h>
#include "game_html.h"

namespace {
const char* AP_SSID = "SlowRoads-ESP8266";
const IPAddress AP_IP(192, 168, 4, 1);
const IPAddress AP_NETMASK(255, 255, 255, 0);
const uint8_t DNS_PORT = 53;
const uint16_t SSE_PORT = 81;
const uint32_t SAVE_MAGIC = 0x53523832UL; // "SR82"

// Physical switch pins (active LOW via INPUT_PULLUP -> GND)
// D3 = GPIO0 (W / Forward), D2 = GPIO4 (A / Left), D1 = GPIO5 (D / Right)
const uint8_t PIN_W = D3;
const uint8_t PIN_A = D2;
const uint8_t PIN_D = D1;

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

uint8_t rawMask = 0;
uint8_t stableMask = 0;
uint8_t lastPushedMask = 255;
uint32_t debounceMs = 0;
uint32_t lastSseBeatMs = 0;

uint8_t readButtonsMask() {
  uint8_t m = 0;
  if (digitalRead(PIN_W) == LOW) m |= 1; // Bit 0: D3 -> W
  if (digitalRead(PIN_A) == LOW) m |= 2; // Bit 1: D2 -> A
  if (digitalRead(PIN_D) == LOW) m |= 4; // Bit 2: D1 -> D
  return m;
}

void pushSseMask(uint8_t mask) {
  char msg[20];
  int len = snprintf(msg, sizeof(msg), "data: %u\n\n", mask);
  for (int i = 0; i < 2; i++) {
    if (sseClients[i] && sseClients[i].connected()) {
      sseClients[i].write(reinterpret_cast<const uint8_t*>(msg), len);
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
    stableMask = cur;
    Serial.printf("HW Pins -> D3(W):%u D2(A):%u D1(D):%u\n",
                  (stableMask & 1) ? 1 : 0, (stableMask & 2) ? 1 : 0, (stableMask & 4) ? 1 : 0);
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

void serveGame() {
  digitalWrite(LED_BUILTIN, LOW);
  server.sendHeader("Content-Encoding", "gzip");
  server.sendHeader("Vary", "Accept-Encoding");
  server.sendHeader("Cache-Control", "public, max-age=300");
  server.send_P(200, PSTR("text/html; charset=utf-8"), reinterpret_cast<PGM_P>(GAME_HTML_GZ), GAME_HTML_GZ_LEN);
  digitalWrite(LED_BUILTIN, HIGH);
}

void handlePortalRedirect() {
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.send(302, "text/plain", "");
}

void handleApiInfo() {
  char buf[208];
  snprintf(
      buf, sizeof(buf),
      "{\"ssid\":\"%s\",\"ip\":\"192.168.4.1\",\"chip\":\"%06X\",\"heap\":%u,\"clients\":%u,\"km\":%.2f,\"gz\":%u,\"m\":%u}",
      AP_SSID, ESP.getChipId(), ESP.getFreeHeap(), WiFi.softAPgetStationNum(),
      savedState.totalKm, static_cast<unsigned>(GAME_HTML_GZ_LEN), stableMask);
  server.send(200, "application/json", buf);
}

void handleApiIn() {
  char buf[40];
  snprintf(buf, sizeof(buf), "{\"m\":%u}", stableMask);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", buf);
}

void handleApiSave() {
  if (server.hasArg("km")) {
    float km = server.arg("km").toFloat();
    if (isfinite(km) && km >= 0.0f && km < 1e7f) {
      if (km > savedState.totalKm) {
        savedState.totalKm = km;
      }
      if (fabsf(savedState.totalKm - lastCommittedKm) >= 0.15f) {
        lastCommittedKm = savedState.totalKm;
        EEPROM.put(0, savedState);
        EEPROM.commit();
      }
    }
  }
  server.send(200, "application/json", "{\"ok\":true}");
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

  pinMode(PIN_W, INPUT_PULLUP);
  pinMode(PIN_A, INPUT_PULLUP);
  pinMode(PIN_D, INPUT_PULLUP);
  stableMask = rawMask = readButtonsMask();

  Serial.begin(115200);
  delay(100);
  Serial.println();
  Serial.println(F("=== SlowRoads ESP8266 NodeMCU 12E ==="));

  loadSavedState();

  WiFi.persistent(false);
  WiFi.mode(WIFI_AP);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.softAPConfig(AP_IP, AP_IP, AP_NETMASK);
  bool apOk = WiFi.softAP(AP_SSID, nullptr, 1, 0, 4);

  dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
  dnsServer.start(DNS_PORT, "*", AP_IP);

  server.on("/", HTTP_GET, serveGame);
  server.on("/index.html", HTTP_GET, serveGame);
  server.on("/api/info", HTTP_GET, handleApiInfo);
  server.on("/api/in", HTTP_GET, handleApiIn);
  server.on("/api/save", HTTP_POST, handleApiSave);

  // Captive portal probe endpoints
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

  Serial.printf("AP Started: %s (%s)\n", AP_SSID, apOk ? "OK" : "FAIL");
  Serial.print(F("Open in browser: http://"));
  Serial.println(WiFi.softAPIP());
  Serial.printf("HW Switch Pins (active LOW): D3=W(GPIO%u), D2=A(GPIO%u), D1=D(GPIO%u)\n",
                PIN_W, PIN_A, PIN_D);
  Serial.printf("Embedded game size: %u bytes (gzip)\n", static_cast<unsigned>(GAME_HTML_GZ_LEN));
  Serial.printf("Free heap: %u bytes | Saved odometer: %.2f km\n", ESP.getFreeHeap(), savedState.totalKm);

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
    Serial.printf("Connected stations: %u | Free heap: %u B\n", clients, ESP.getFreeHeap());
  }

  // Non-blocking heartbeat LED
  uint32_t period = clients > 0 ? 600 : 2200;
  if (!ledPulseOn && (now - lastLedMs >= period)) {
    lastLedMs = now;
    ledPulseOn = true;
    ledOffMs = now + 20;
    digitalWrite(LED_BUILTIN, LOW);
  }
  if (ledPulseOn && (int32_t)(now - ledOffMs) >= 0) {
    ledPulseOn = false;
    digitalWrite(LED_BUILTIN, HIGH);
  }
}
