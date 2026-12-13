# Slow Roads — ESP8266 NodeMCU 12E

A self-contained, offline 3D procedural driving game inspired by [slowroads.io](https://slowroads.io) hosted directly from an ESP8266 NodeMCU 12E in Wi-Fi Access Point mode — featuring a 3 MB LittleFS MP3 music player, physical GPIO switch controls, and dynamic CPU battery saving.

## How to Play

1. Power the NodeMCU 12E via USB.
2. Connect your phone or computer to **`SlowRoads-ESP8266`** (Wi-Fi password: **`drivingsim54`**).
3. Open **`http://192.168.4.1/`** in any browser.

## Physical Switch Wiring (NodeMCU 12E)

Wire momentary buttons between each pin and **GND** (`INPUT_PULLUP`, active LOW):

| NodeMCU Pin | GPIO | Action |
| :--- | :--- | :--- |
| **`D3`** (or onboard `FLASH` button) | GPIO 0 | `W` (Forward) |
| **`D2`** | GPIO 4 | `A` (Steer Left) |
| **`D1`** | GPIO 5 | `D` (Steer Right) |

> Note: Do not hold `D3` (GPIO0) down while powering on or pressing `RST`.

## Driving & Music Controls

| Key | Action |
| :--- | :--- |
| `5` | Toggle Full UI & Keybind Legend ON / OFF |
| `W` / `↑` | Forward (up to `120 km/h` normal) |
| `Shift` | Boost (up to `186 km/h` with speed-slip challenge) |
| `S` / `↓` | Brake / Reverse |
| `A` / `D` or `←` / `→` | Steer Left / Right |
| `Space` | Pause/Play MP3 (when music active) or Brake (configurable in Settings) |
| `1`–`4`, `6`–`9`, `0`, `Shift+5` | Seek MP3 track `0%`–`90%` (YouTube-style) |
| `P` | Show/Hide Apple-style Dynamic Island MP3 Popup |
| `Q` / `E` | Cycle Weather (`Clear`, `Mist`, `Overcast`, `Rain`, `Snow`) |
| `C` | Cycle Camera (`Chase`, `Driver` First-Person Cockpit, `Close`, `Hood`, `Scenic`) |
| `F` | Cycle Assist (`Manual`, `Auto-Steer`, `Cruise`, `Autopilot`) |
| `B` / `V` | Cycle 8 Biomes / 4 Vehicles |
| `L` / `M` | Headlights / Engine Sound Synth |
| `R` / `N` / `H` | Reset to Road / New Seed / Toggle Bottom Telemetry |

## ESP8266 Storage & Power Features

- **Flash Partition (`eesz=4M3M`):** `3 MB` LittleFS flash filesystem for uploading as many MP3 tracks as fit inside the storage meter in **Settings**.
- **HTTP Range Streaming (`206 Partial Content`):** Instant YouTube-style `1`–`9` and scrub-bar seeking directly from ESP flash.
- **Dynamic CPU Governor:** Boots and renders at **`160 MHz`**, then automatically drops to **`80 MHz`** after client page render completes and after **3 minutes** of inactivity to save battery, scaling straight back to **`160 MHz`** on any new request or button press.

## Build & Flash

```bash
python3 build_assets.py
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2:eesz=4M3M,xtal=160 sketch
arduino-cli upload -p /dev/ttyUSB0 --fqbn esp8266:esp8266:nodemcuv2:eesz=4M3M,xtal=160,baud=230400 sketch
```
