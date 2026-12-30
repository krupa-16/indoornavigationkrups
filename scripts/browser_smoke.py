"""Browser regression using a temporary database and Chromium test media only."""

import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
password = secrets.token_hex(16)


def exercise(browser, url):
    errors = []
    p = browser.new_page(viewport={"width": 1366, "height": 860})
    p.set_default_timeout(7000)
    p.on("pageerror", lambda e: errors.append(str(e)))

    def click(name):
        p.get_by_role("button", name=name, exact=True).click()

    def fill(name, value):
        p.get_by_label(name, exact=True).fill(value)

    def capture(name):
        if os.getenv("SCREENSHOTS"):
            p.screenshot(path=os.environ["SCREENSHOTS"] + "/" + name + ".png", full_page=True)
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")

    try:
        p.goto(url)
        click("Admin")
        fill("Username", "admin")
        fill("Password", password)
        click("Sign in")
        click("New building")
        fill("Building name", "Engineering Block")
        click("Create building")
        for name, x in (("Lobby", "0"), ("Robotics Lab", "10")):
            fill("Place name", name)
            fill("X coordinate", x)
            click("Add place")
            expect(p.get_by_role("button", name="New place")).to_be_visible()
            if name == "Lobby":
                click("New place")
        click("Connections")
        p.locator("input[name=distance]").fill("10")
        click("Save and confirm connection")
        expect(p.get_by_role("button", name="Remove connection")).to_be_visible()
        click("Review")
        p.once("dialog", lambda d: d.accept())
        click("Publish building")
        expect(p.get_by_role("button", name="Unpublish", exact=True)).to_be_visible()
        click("Sign out")
        expect(p.get_by_role("button", name="Admin", exact=True)).to_be_visible()
        capture("home")
        for width in (1366, 390):
            context = browser.new_context(
                viewport={"width": width, "height": 840}, has_touch=width < 500, is_mobile=width < 500
            )
            p = context.new_page()
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.set_default_timeout(8500)
            p.goto(url)
            p.get_by_text("Engineering Block", exact=True).click()
            click("Get directions")
            expect(p.locator("ol li")).to_have_count(3)
            capture("route" + str(width))
            if width == 390:
                p.add_init_script(
                    "Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>Promise.reject(new DOMException('Denied','NotAllowedError'))})"
                )
                p.reload()
                p.get_by_text("Engineering Block", exact=True).click()
                click("Navigate with camera")
                expect(p.get_by_text("Camera permission denied.", exact=False)).to_be_visible()
                click("Stop camera")
                capture("mobile")
            else:
                # Deterministic MediaStream in headless builds without media hardware.
                p.evaluate("""() => {
                    const c=document.createElement('canvas');c.width=640;c.height=480
                    const ctx=c.getContext('2d')
                    setInterval(()=>{ctx.fillStyle='white';ctx.fillRect(0,0,640,480);ctx.fillStyle='black';ctx.fillText(Date.now(),80,80)},80)
                    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>c.captureStream(12)})
                }""")
                with p.expect_response(lambda r: r.url.endswith("/frame"), timeout=16000) as response:
                    click("Navigate with camera")
                assert response.value.ok, response.value.text()
                p.evaluate("window.track=document.querySelector('video').srcObject.getVideoTracks()[0]")
                click("Pause")
                p.wait_for_function("window.track.readyState==='ended'")
                click("Resume")
                p.wait_for_function("!!document.querySelector('video').srcObject")
                p.evaluate("window.track=document.querySelector('video').srcObject.getVideoTracks()[0]")
                click("Stop camera")
                p.wait_for_function("window.track.readyState==='ended'")
                click("3D view")
                expect(p.frame_locator("iframe").locator("canvas").first).to_be_visible()
            context.close()
        assert not errors, errors
        print("Admin, visitor, mobile, camera lifecycle, denied permission and 3D checks passed")
    except Exception:
        if not p.is_closed():
            print(p.locator("body").inner_text(), errors)
        raise


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        url = f"http://127.0.0.1:{port}"
        env = dict(
            os.environ,
            INDNAV_DATA=temp,
            INDNAV_ADMIN_USER="admin",
            INDNAV_ADMIN_PASSWORD=password,
            INDNAV_HOSTS="127.0.0.1",
            INDNAV_HTTPS="0",
        )
        server = subprocess.Popen([sys.executable, "-m", "uvicorn", "app:app", "--port", str(port)], cwd=root, env=env)
        try:
            for _ in range(100):
                try:
                    with urllib.request.urlopen(url + "/api/health", timeout=2):
                        break
                except OSError:
                    time.sleep(0.2)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.getenv("CHROMIUM"),
                    args=["--use-fake-device-for-media-stream", "--enable-unsafe-swiftshader"],
                )
                exercise(browser, url)
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=15)
