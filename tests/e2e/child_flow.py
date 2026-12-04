"""Browser E2E: drives the real UI against the real submit handler (see mock-supabase.ts)."""
import json, sys, urllib.request
from playwright.sync_api import sync_playwright, expect

BASE, API = "http://127.0.0.1:4173", "http://127.0.0.1:54399"
get = lambda p: json.load(urllib.request.urlopen(API + p))
FIXTURE = "tests/fixtures/sample.jpg"
ok = lambda m: print("PASS", m)

def draw(page):
    box = page.locator(".canvas-stage canvas").bounding_box()
    page.mouse.move(box["x"] + 150, box["y"] + 100); page.mouse.down()
    for i in range(12): page.mouse.move(box["x"] + 150 + i * 20, box["y"] + 100 + (i % 3) * 40)
    page.mouse.up()

with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox"])
    page = b.new_page(viewport={"width": 1200, "height": 900})
    page.route("**/fonts.googleapis.com/**", lambda r: r.abort())
    page.route("**/fonts.gstatic.com/**", lambda r: r.abort())
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(BASE + "/parent")
    page.fill("input[name=nickname]", "سارة")
    page.locator("label.consent").click()
    page.click("button.big-action")
    page.wait_for_url("**/collect")
    expect(page.locator(".target-digit")).to_have_text("0")

    # 1) digital drawing -> saved, +10 points, only then the next digit appears
    draw(page); page.click("button:has-text(\"حفظ الرسمة\")")
    expect(page.locator(".saved-panel")).to_be_visible()
    expect(page.locator(".game-score strong")).to_have_text("10")
    data = get("/debug/samples"); assert len(data["rows"]) == 1, data
    r = data["rows"][0]
    assert (r["digit_label"], r["challenge_type"], r["collection_method"], r["review_status"], r["original_image_path"]) == (0, "normal", "digital", "pending", None), r
    assert r["cropped_image_path"].startswith("digital/0/") and r["cropped_image_path"].endswith(".png")
    assert r["selected_character"] == "bear" and r["writer_id"] and r["dominant_hand"] == "unknown"
    assert "سارة" not in json.dumps(data, ensure_ascii=False), "nickname must never reach the server"
    ok("digital drawing saved with correct metadata, status pending, nickname not sent")
    writer = r["writer_id"]

    # 2) server outage -> Arabic error, NO stars, retry succeeds once (no duplicate)
    expect(page.locator(".target-digit")).to_have_text("1", timeout=5000)
    urllib.request.urlopen(API + "/debug/fail-next-insert")
    draw(page); page.click("button:has-text(\"حفظ الرسمة\")")
    expect(page.locator(".submit-error")).to_be_visible()
    assert "رسمتك ما زالت هنا" in page.locator(".submit-error").inner_text()
    expect(page.locator(".game-score strong")).to_have_text("10")
    assert len(get("/debug/samples")["rows"]) == 1
    expect(page.locator(".target-digit")).to_have_text("1")
    ok("failed save: friendly Arabic error, no stars, child stays on the same digit")
    page.click("button:has-text(\"حفظ الرسمة\")")
    expect(page.locator(".game-score strong")).to_have_text("20")
    rows = get("/debug/samples")["rows"]; assert len(rows) == 2 and rows[1]["digit_label"] == 1, rows
    assert {x["writer_id"] for x in rows} == {writer}
    ok("retry after failure saved exactly one record; same anonymous writer id within the session")

    # 3) paper photo -> original + cropped stored
    expect(page.locator(".target-digit")).to_have_text("2", timeout=5000)
    page.click(".method-tabs button:nth-child(2)")
    page.set_input_files("input[type=file]", FIXTURE)
    page.wait_for_selector(".crop-stage img")
    page.click("button:has-text(\"حفظ القصاصة\")")
    expect(page.locator(".game-score strong")).to_have_text("30")
    data = get("/debug/samples"); r = data["rows"][2]
    assert r["collection_method"] == "paper" and r["digit_label"] == 2 and r["original_image_path"].startswith("paper/2/") and r["cropped_image_path"].startswith("paper/2/"), r
    assert any(k.startswith("original-handwriting/paper/2/") for k in data["storage"]) and any(k.startswith("processed-handwriting/paper/2/") for k in data["storage"])
    assert r["image_width"] == 520 and r["image_height"] == 520
    ok("paper photo saved: original in original-handwriting, 520x520 crop in processed-handwriting")

    assert not errors, errors
    ok("no uncaught page errors")
    page.screenshot(path="/tmp/e2e_collect.png")
    b.close()
print("E2E OK")
