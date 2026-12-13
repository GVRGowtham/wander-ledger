#!/usr/bin/env python3
"""
Automated real-Android emulator fresh-install UX walkthrough for Wanderer's Ledger.
Drives the installed APK purely via ADB + uiautomator XML inspection and saves
raw device screenshots (no overlays, frames, or synthetic edits) for blind UX testing.
"""
import argparse
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Optional, Tuple

PKG = "com.wanderledger.app"
BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")


def adb(*args: str, check: bool = True, capture: bool = True) -> subprocess.CompletedProcess:
    cmd = ["adb", *args]
    return subprocess.run(
        cmd,
        check=check,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
    )


def log(msg: str, log_lines: List[str]) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    log_lines.append(line)


def dump_ui() -> Optional[ET.Element]:
    for _ in range(3):
        adb("shell", "rm", "-f", "/sdcard/window_dump.xml", check=False)
        res = adb("shell", "uiautomator", "dump", "/sdcard/window_dump.xml", check=False)
        if res.returncode == 0:
            xml_res = adb("exec-out", "cat", "/sdcard/window_dump.xml", check=False)
            raw = xml_res.stdout.decode("utf-8", errors="replace").strip()
            if raw.startswith("<?xml") or raw.startswith("<hierarchy"):
                try:
                    return ET.fromstring(raw)
                except ET.ParseError:
                    pass
        time.sleep(0.8)
    return None


def parse_center(bounds: str) -> Optional[Tuple[int, int]]:
    m = BOUNDS_RE.match(bounds or "")
    if not m:
        return None
    x1, y1, x2, y2 = map(int, m.groups())
    if x2 <= x1 or y2 <= y1:
        return None
    return ((x1 + x2) // 2, (y1 + y2) // 2)


def find_node(
    root: Optional[ET.Element],
    *,
    text_contains: Optional[str] = None,
    desc_contains: Optional[str] = None,
    min_x: int = 0,
    min_y: int = 0,
    max_y: int = 99999,
) -> Optional[Tuple[int, int, str]]:
    if root is None:
        return None
    t_needle = text_contains.lower() if text_contains else None
    d_needle = desc_contains.lower() if desc_contains else None

    for node in root.iter("node"):
        txt = (node.attrib.get("text") or "").strip()
        desc = (node.attrib.get("content-desc") or "").strip()
        center = parse_center(node.attrib.get("bounds", ""))
        if not center:
            continue
        cx, cy = center
        if cx < min_x or cy < min_y or cy > max_y:
            continue
        if t_needle and t_needle in txt.lower():
            return (cx, cy, f"text='{txt}'")
        if d_needle and d_needle in desc.lower():
            return (cx, cy, f"desc='{desc}'")
    return None


def tap(x: int, y: int, wait_s: float = 1.6) -> None:
    adb("shell", "input", "tap", str(x), str(y), check=False)
    time.sleep(wait_s)


def swipe(x1: int, y1: int, x2: int, y2: int, dur_ms: int = 350, wait_s: float = 1.2) -> None:
    adb("shell", "input", "swipe", str(x1), str(y1), str(x2), str(y2), str(dur_ms), check=False)
    time.sleep(wait_s)


def press_back(wait_s: float = 1.4) -> None:
    adb("shell", "input", "keyevent", "4", check=False)
    time.sleep(wait_s)


def screencap(out_dir: Path, name: str, log_lines: List[str], save_xml: bool = False) -> None:
    dismiss_any_system_dialog(log_lines)
    res = adb("exec-out", "screencap", "-p", check=False)
    path = out_dir / name
    if res.returncode == 0 and len(res.stdout) > 1000:
        path.write_bytes(res.stdout)
        log(f"CAPTURED {name} ({len(res.stdout) // 1024} KB)", log_lines)
    else:
        log(f"WARN: failed to capture {name}", log_lines)
    if save_xml:
        root = dump_ui()
        if root is not None:
            (out_dir / f"{Path(name).stem}.xml").write_text(
                ET.tostring(root, encoding="unicode"), encoding="utf-8"
            )


def tap_match(
    log_lines: List[str],
    *,
    text: Optional[str] = None,
    desc: Optional[str] = None,
    min_x: int = 0,
    min_y: int = 0,
    max_y: int = 99999,
    scroll_attempts: int = 0,
    wait_s: float = 1.8,
) -> bool:
    for attempt in range(scroll_attempts + 1):
        root = dump_ui()
        hit = find_node(
            root,
            text_contains=text,
            desc_contains=desc,
            min_x=min_x,
            min_y=min_y,
            max_y=max_y,
        )
        if not hit and dismiss_any_system_dialog(log_lines):
            root = dump_ui()
            hit = find_node(
                root,
                text_contains=text,
                desc_contains=desc,
                min_x=min_x,
                min_y=min_y,
                max_y=max_y,
            )
        if hit:
            cx, cy, matched = hit
            log(f"TAP ({cx},{cy}) matched {matched}", log_lines)
            tap(cx, cy, wait_s=wait_s)
            return True
        if attempt < scroll_attempts:
            swipe(540, 1750, 540, 750, dur_ms=400, wait_s=1.0)
    log(f"MISS: could not find text={text!r} desc={desc!r}", log_lines)
    return False


def ensure_app_foreground(log_lines: List[str]) -> None:
    res = adb("shell", "dumpsys", "window", check=False)
    out = res.stdout.decode("utf-8", errors="replace")
    if PKG not in out or "mCurrentFocus=Window{" in out and PKG not in out.split("mCurrentFocus=")[1].splitlines()[0]:
        log("Re-foregrounding Wanderer's Ledger activity", log_lines)
        adb("shell", "am", "start", "-n", f"{PKG}/.MainActivity", check=False)
        time.sleep(2.0)


_APP_ANR_CONSECUTIVE = 0


def dismiss_any_system_dialog(log_lines: List[str]) -> bool:
    global _APP_ANR_CONSECUTIVE
    dismissed = False
    for _ in range(3):
        root = dump_ui()
        if root is None:
            break
        # Handle Android emulator ANR dialogs safely:
        # - Close ANY non-Wanderer system/launcher ANR immediately
        # - For Wanderer's Ledger ANR: tap Wait once; if it stays wedged (2nd ANR),
        #   force-stop and relaunch cleanly so SwiftShader recovers instead of stalling
        anr = find_node(root, text_contains="isn't responding") or find_node(
            root, text_contains="keeps stopping"
        )
        if anr:
            is_app_anr = bool(find_node(root, text_contains="Wanderer"))
            if is_app_anr:
                _APP_ANR_CONSECUTIVE += 1
            else:
                _APP_ANR_CONSECUTIVE = 0

            force_restart = is_app_anr and _APP_ANR_CONSECUTIVE >= 2
            want_close = (not is_app_anr) or force_restart
            btn = (
                (find_node(root, text_contains="Close app") or find_node(root, text_contains="Wait"))
                if want_close
                else (find_node(root, text_contains="Wait") or find_node(root, text_contains="Close app"))
            )
            if btn:
                tap(btn[0], btn[1], wait_s=2.0)
                kind = "app-restart" if force_restart else ("app" if is_app_anr else "system")
                log(f"Dismissed Android ANR dialog ({kind}) via {btn[2]}", log_lines)
                if force_restart:
                    _APP_ANR_CONSECUTIVE = 0
                    adb("shell", "am", "force-stop", PKG, check=False)
                    time.sleep(1.5)
                    adb("shell", "am", "start", "-n", f"{PKG}/.MainActivity", check=False)
                    time.sleep(4.5)
                else:
                    ensure_app_foreground(log_lines)
                dismissed = True
                continue
        else:
            _APP_ANR_CONSECUTIVE = 0

        # Handle Android runtime permission dialogs
        hit = None
        for needle in ("While using the app", "Allow", "Got it"):
            hit = find_node(root, text_contains=needle)
            if hit:
                break
        if hit:
            tap(hit[0], hit[1], wait_s=1.2)
            log(f"Dismissed system dialog via {hit[2]}", log_lines)
            dismissed = True
            continue
        break
    return dismissed


def wait_for_app_ready(log_lines: List[str], timeout_s: int = 55) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        dismiss_any_system_dialog(log_lines)
        root = dump_ui()
        if root is not None:
            for needle in ("Quick Setup", "Continue Offline", "Sample Trips", "Wanderer"):
                if find_node(root, text_contains=needle):
                    log(f"App UI ready (saw {needle!r})", log_lines)
                    return True
        time.sleep(2.0)
    log("WARN: timed out waiting for Welcome screen", log_lines)
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="Output directory for raw PNG screenshots")
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    log_lines: List[str] = []

    # Let fresh Android emulator finish boot settle & suppress background ANR popups
    adb("shell", "svc", "power", "stayon", "true", check=False)
    adb("shell", "settings", "put", "secure", "anr_show_background", "0", check=False)
    adb("shell", "pm", "clear", PKG, check=False)
    time.sleep(6.0)
    dismiss_any_system_dialog(log_lines)

    adb("shell", "am", "start", "-n", f"{PKG}/.MainActivity", check=True)
    log("Launched Wanderer's Ledger fresh install", log_lines)

    wait_for_app_ready(log_lines, timeout_s=55)
    dismiss_any_system_dialog(log_lines)
    time.sleep(2.5)

    # 1. Cold-launch Welcome Screen (above the fold)
    screencap(out_dir, "01_welcome_top.png", log_lines)

    # 2. Gentle mid-screen scroll to verify bottom CTAs & footer (avoids Android gesture edge)
    swipe(540, 1400, 540, 900, dur_ms=380, wait_s=1.4)
    screencap(out_dir, "02_welcome_scrolled.png", log_lines)

    # 3. Tap Continue Offline -> Empty Trips Hub
    ensure_app_foreground(log_lines)
    if not tap_match(log_lines, text="Continue Offline", scroll_attempts=2, wait_s=2.5):
        tap_match(log_lines, text="Start Offline", scroll_attempts=1, wait_s=2.5)
    dismiss_any_system_dialog(log_lines)
    screencap(out_dir, "03_empty_trips_hub.png", log_lines)

    # 4. Tap + Trip -> New Trip Form (see how creating a first trip feels)
    if tap_match(log_lines, text="+ Trip", max_y=450, wait_s=2.0):
        screencap(out_dir, "04_new_trip_form.png", log_lines)
        press_back(wait_s=1.5)

    # 5. Bottom Tab -> Map (Empty state!)
    if tap_match(log_lines, text="Map", min_y=1850, wait_s=2.0):
        screencap(out_dir, "05_empty_map.png", log_lines)

    # 6. Bottom Tab -> Studio (Empty state!)
    if tap_match(log_lines, text="Studio", min_y=1850, wait_s=2.0):
        screencap(out_dir, "06_empty_studio.png", log_lines)

    # 7. Bottom Tab -> Passport (Empty Passport & Vault tab)
    if tap_match(log_lines, text="Passport", min_y=1850, wait_s=2.0):
        screencap(out_dir, "07_empty_passport_vault.png", log_lines)
        # 8. Switch to Settings & Backup sub-tab
        if tap_match(log_lines, text="Settings & Backup", wait_s=1.8):
            screencap(out_dir, "08_passport_settings.png", log_lines)
            tap_match(log_lines, text="Passport & Vault", wait_s=1.2)

    # 9. Go back to Trips -> Load 2 Demo Trips to explore populated app!
    tap_match(log_lines, text="Trips", min_y=1850, wait_s=1.8)
    if not tap_match(log_lines, text="Explore Demo Trips", scroll_attempts=2, wait_s=3.5):
        # Fallback via Map's Try 2 Demo Trips CTA
        tap_match(log_lines, text="Map", min_y=1850, wait_s=1.6)
        tap_match(log_lines, text="Try 2 Demo Trips", scroll_attempts=1, wait_s=3.5)
        tap_match(log_lines, text="Trips", min_y=1850, wait_s=1.8)

    time.sleep(2.0)
    screencap(out_dir, "09_trips_hub_populated.png", log_lines)

    # 10. Scroll populated Trips Hub slightly to see Upcoming / Past cards
    swipe(540, 1700, 540, 750, dur_ms=420, wait_s=1.4)
    screencap(out_dir, "10_trips_hub_scrolled.png", log_lines)
    swipe(540, 750, 540, 1750, dur_ms=420, wait_s=1.4)

    # 11. Global Currency Converter modal from Trips Hub quick actions bar
    if tap_match(log_lines, desc="Pocket FX Converter", max_y=550, wait_s=1.8):
        screencap(out_dir, "11_pocket_fx_modal.png", log_lines)
        press_back(wait_s=1.4)

    # 12. Quick Add Expense (Quick Spend) modal from Trips Hub quick actions bar
    if tap_match(log_lines, desc="Quick Add Expense", max_y=550, wait_s=1.8) or tap_match(
        log_lines, text="Spend", max_y=550, wait_s=1.8
    ):
        screencap(out_dir, "12_quick_add_spend.png", log_lines)
        press_back(wait_s=1.4)

    # 13. Ask My Ledger 2.0 modal from Trips Hub search bar (✨ Ask pill on right)
    if tap_match(log_lines, text="Ask", min_x=650, max_y=900, wait_s=2.0):
        screencap(out_dir, "13_ask_ledger_modal.png", log_lines)
        press_back(wait_s=1.4)

    # 14. Open the active/first demo trip -> capture smart default tab
    opened = tap_match(log_lines, text="Open", min_y=500, max_y=1700, wait_s=2.4)
    if not opened:
        opened = tap_match(log_lines, text="Switzerland", min_y=500, max_y=1800, wait_s=2.4)
    if not opened:
        opened = tap_match(log_lines, text="Tokyo", min_y=500, max_y=1800, wait_s=2.4)
    if not opened:
        tap(540, 1050, wait_s=2.4)

    screencap(out_dir, "14_trip_detail_default.png", log_lines)

    # 15. Trip Detail -> Bookings scrolled view (default already lands on Bookings for active trip)
    swipe(540, 1750, 540, 800, dur_ms=420, wait_s=1.3)
    screencap(out_dir, "15_trip_bookings_scrolled.png", log_lines)
    swipe(540, 800, 540, 1800, dur_ms=420, wait_s=1.2)

    # 16. Trip Detail -> Plan tab (Places & Packing)
    if tap_match(log_lines, text="Plan", max_y=900, wait_s=1.8):
        screencap(out_dir, "17_trip_plan.png", log_lines)

    # 17. Trip Detail -> Spend tab
    if tap_match(log_lines, text="Spend", max_y=900, wait_s=1.8):
        screencap(out_dir, "18_trip_spend.png", log_lines)

    # 18. Trip Detail -> Memories tab
    if tap_match(log_lines, text="Memories", max_y=900, wait_s=1.8):
        screencap(out_dir, "19_trip_memories.png", log_lines)

    # Back to Trips Hub
    press_back(wait_s=1.6)

    # 19. Populated Offline Vector Scratch-Map
    if tap_match(log_lines, text="Map", min_y=1850, wait_s=2.4):
        screencap(out_dir, "20_map_populated.png", log_lines)

    # 20. Populated Studio Tab
    if tap_match(log_lines, text="Studio", min_y=1850, wait_s=2.0):
        screencap(out_dir, "21_studio_populated.png", log_lines)

    # 21. Populated Passport Tab
    if tap_match(log_lines, text="Passport", min_y=1850, wait_s=2.0):
        screencap(out_dir, "22_passport_populated.png", log_lines)

    # Save crawl log (for engineering verification only — NOT given to blind UX subagent)
    (out_dir / "_crawl_log.txt").write_text("\n".join(log_lines) + "\n", encoding="utf-8")
    pngs = sorted(out_dir.glob("*.png"))
    log(f"DONE: captured {len(pngs)} real Android emulator screenshots.", log_lines)
    return 0 if len(pngs) >= 10 else 1


if __name__ == "__main__":
    sys.exit(main())
