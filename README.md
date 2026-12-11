# Slow Roads — ESP8266 NodeMCU 12E

A self-contained, offline 3D procedural driving game inspired by [slowroads.io](https://slowroads.io) hosted directly from an ESP8266 NodeMCU 12E in Wi-Fi Access Point mode.

## How to Play

1. Power the NodeMCU 12E via USB.
2. Connect your phone or laptop to **`SlowRoads-ESP8266`** (open Wi-Fi AP).
3. Open **`http://192.168.4.1/`** in a browser.

## Physical Switch Wiring (NodeMCU 12E)

Wire momentary push-buttons between each pin and **GND** (`INPUT_PULLUP`, active LOW):

| NodeMCU Pin | GPIO | Action |
| :--- | :--- | :--- |
| **`D3`** (also onboard `FLASH` button) | GPIO 0 | `W` (Forward) |
| **`D2`** | GPIO 4 | `A` (Steer Left) |
| **`D1`** | GPIO 5 | `D` (Steer Right) |

> Note: Do not hold `D3` (GPIO0) down while powering on or pressing `RST`, as GPIO0 held LOW at boot enters UART flash mode.

## Keyboard & UI Controls

| Key | Action |
| :--- | :--- |
| `5` | Toggle Full UI & Keybind Legend ON / OFF |
| `W` / `↑` | Forward |
| `S` / `↓` | Reverse |
| `A` / `D` or `←` / `→` | Steer Left / Right |
| `Space` | Brakes |
| `Shift` | Boost |
| `Q` / `E` | Cycle Weather (`Clear`, `Mist`, `Overcast`, `Rain`, `Snow`) |
| `C` | Cycle Camera (`Chase`, `Driver` First-Person Cockpit, `Close`, `Hood`, `Scenic`) |
| `B` / `V` | Cycle Biome / Vehicle |
| `F` / `L` / `M` | Auto-Drive / Headlights / Sound Synth |
| `R` / `N` / `H` | Reset to Road / New Seed / Toggle Bottom Telemetry |

## Build & Flash

```bash
python3 build_assets.py
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 sketch
arduino-cli upload -p /dev/ttyUSB0 --fqbn esp8266:esp8266:nodemcuv2 sketch
```
