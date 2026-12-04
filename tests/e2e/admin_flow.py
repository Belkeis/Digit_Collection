"""Browser E2E for the admin panel against a mocked Supabase HTTP API (wire format of supabase-js).
Database-level authorization is proven separately in tests/db (real Postgres + RLS)."""
import base64, io, json, re, zipfile
from playwright.sync_api import sync_playwright, expect

BASE, API = "http://127.0.0.1:4173", "http://127.0.0.1:54399"
PNG = open("tests/fixtures/sample.png", "rb").read()
ok = lambda m: print("PASS", m)
b64 = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
JWT = f'{b64({"alg":"HS256"})}.{b64({"sub":"u1","exp":4102444800,"role":"authenticated"})}.sig'

def sample(i, **o):
    s = dict(id=f"00000000-0000-4000-8000-{i:012d}", digit_label=i % 10, challenge_type="normal", collection_method="digital",
             writer_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", selected_character="bear", dominant_hand="unknown", writing_hand="unknown",
             created_at="2026-05-01T10:00:00+00:00", review_status="pending", reviewer_note=None, image_width=64, image_height=48,
             cropped_image_path=f"digital/{i%10}/{i}.png", original_image_path=None)
    s.update(o); return s
ROWS = [sample(1), sample(2, collection_method="paper", cropped_image_path="paper/2/2.jpg", original_image_path="paper/2/2-o.jpg", challenge_type="other_hand"),
        sample(3, review_status="approved"), sample(14, review_status="approved", collection_method="paper", cropped_image_path="paper/4/14.jpg", original_image_path="paper/4/14-o.jpg")]
STATS = dict(total=4, approved=2, pending=2, rejected=0, unique_writers=1, paper=2, digital=2, last_7_days=4,
             by_digit={str(d): (1 if d in (1, 2, 3, 4) else 0) for d in range(10)},
             by_challenge=dict(normal=3, other_hand=1, free=0, scale=0, big=0, small=0, mystery=0))

state = dict(admin=True, requests=[], patches=[])
def handle(route, request):
    url, m = request.url, request.method
    path = url.replace(API, "")
    state["requests"].append((m, path))
    J = lambda body, status=200, headers=None: route.fulfill(status=status, body=json.dumps(body), content_type="application/json", headers={"Access-Control-Allow-Origin": "*", **(headers or {})})
    if m == "OPTIONS": return route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"})
    if "/auth/v1/token" in path:
        body = json.loads(request.post_data)
        if body.get("password") != "correct-horse-battery":
            return J({"error": "invalid_grant", "error_description": "Invalid login credentials", "msg": "Invalid login credentials", "code": 400}, 400)
        return J({"access_token": JWT, "token_type": "bearer", "expires_in": 3600, "expires_at": 4102444800, "refresh_token": "r", "user": {"id": "u1", "email": body["email"], "aud": "authenticated", "role": "authenticated", "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z"}})
    if "/auth/v1/logout" in path: return route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*"})
    if path.startswith("/rest/v1/rpc/is_admin"): return J(state["admin"])
    if path.startswith("/rest/v1/rpc/get_admin_statistics"): return J(STATS)
    if path.startswith("/rest/v1/handwriting_samples"):
        if m == "PATCH":
            body = json.loads(request.post_data); state["patches"].append((path, body))
            row = dict(ROWS[0], **body)
            return J(row)
        rows = ROWS
        q = re.search(r"digit_label=eq\.(\d)", path)
        if q: rows = [r for r in rows if r["digit_label"] == int(q.group(1))]
        if "review_status=eq.approved" in path: rows = [r for r in rows if r["review_status"] == "approved"]
        off = re.search(r"offset=(\d+)", path); lim = re.search(r"limit=(\d+)", path)
        o, l = int(off.group(1)) if off else 0, int(lim.group(1)) if lim else 1000
        page = rows[o:o + l]
        return J(page, 200, {"Content-Range": f"{o}-{o+len(page)-1}/{len(rows)}" if page else f"*/{len(rows)}", "Access-Control-Expose-Headers": "Content-Range"})
    if m == "GET" and "/object/sign/" in path: return route.fulfill(status=200, body=PNG, content_type="image/png", headers={"Access-Control-Allow-Origin": "*"})
    if path.startswith("/storage/v1/object/sign/"):
        bucket = path.split("/storage/v1/object/sign/")[1].split("?")[0].strip("/")
        if request.post_data and '"paths"' in request.post_data:
            paths = json.loads(request.post_data)["paths"]
            return J([{"path": p, "signedURL": f"/object/sign/{bucket}/{p}?token=t", "error": None} for p in paths])
        p = bucket.split("/", 1)[1]; b = bucket.split("/", 1)[0]
        return J({"signedURL": f"/object/sign/{b}/{p}?token=t"})
    return route.fulfill(status=404, body="{}", headers={"Access-Control-Allow-Origin": "*"})

with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox"])
    ctx = b.new_context(accept_downloads=True, viewport={"width": 1300, "height": 1000})
    ctx.add_init_script("delete window.showSaveFilePicker;")  # force the in-memory fallback path
    page = ctx.new_page()
    page.route("**/fonts.g*/**", lambda r: r.abort())
    page.route(API + "/**", handle)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(BASE + "/admin")
    expect(page.locator(".login-form")).to_be_visible()

    page.fill("input[name=email]", "admin@school.test"); page.fill("input[name=password]", "wrong")
    page.click("button.primary-button")
    expect(page.locator(".submit-error")).to_contain_text("بيانات الدخول غير صحيحة")
    ok("wrong password shows an Arabic error and stays on the login screen")

    state["admin"] = False
    page.fill("input[name=password]", "correct-horse-battery"); page.click("button.primary-button")
    expect(page.locator(".submit-error")).to_contain_text("لا يملك صلاحية المشرف")
    assert any(m == "POST" and "/auth/v1/logout" in pth for m, pth in state["requests"]), "non-admin must be signed out"
    assert not any(pth.startswith("/rest/v1/handwriting_samples") for m, pth in state["requests"]), "non-admin must not even query samples"
    ok("authenticated NON-admin is rejected, signed out, and never queries sample data")

    state["admin"] = True
    page.click("button.primary-button")
    expect(page.locator(".admin")).to_be_visible()
    expect(page.locator(".stats-row strong").nth(0)).to_have_text("٤")
    expect(page.locator(".bar-item")).to_have_count(10 + 7)
    expect(page.locator(".sample-grid article")).to_have_count(4)
    expect(page.locator(".sample-grid img").first).to_have_attribute("src", re.compile(r"token=t"))
    ok("admin login -> real statistics, 10 digit bars + 7 challenge bars, gallery with signed image URLs")

    page.select_option("select[aria-label=الرقم]", "3")
    expect(page.locator(".sample-grid article")).to_have_count(1)
    assert any("digit_label=eq.3" in pth for _, pth in state["requests"])
    page.select_option("select[aria-label=الرقم]", "all")
    expect(page.locator(".sample-grid article")).to_have_count(4)
    ok("digit filter queries the database with digit_label=eq.3")

    page.locator(".sample-grid article").nth(1).locator("button").click()
    expect(page.locator(".review-dialog")).to_be_visible()
    expect(page.locator(".review-images img")).to_have_count(2)  # cropped + original for a paper sample
    page.fill(".review-note textarea", "  واضح جداً  ")
    page.click("button:has-text('قبول')")
    page.wait_for_timeout(500)
    assert state["patches"], "approve must PATCH the row"
    path, body = state["patches"][-1]
    assert body == {"review_status": "approved", "reviewer_note": "واضح جداً"}, body
    ok("approve sends review_status + trimmed reviewer_note (only review columns)")
    page.keyboard.press("Escape")

    with page.expect_download() as d: page.click("button:has-text('تصدير CSV')")
    csv = open(d.value.path(), encoding="utf-8").read().splitlines()
    assert csv[0].startswith("sample_id,digit_label") and len(csv) == 3, csv   # header + 2 approved
    assert all("approved" not in l for l in csv) and "00000000-0000-4000-8000-000000000003" in csv[1]
    ok("CSV export: header + the 2 approved samples only")

    page.check(".export-originals input")
    with page.expect_download() as d: page.click("button:has-text('تصدير ZIP')")
    z = zipfile.ZipFile(d.value.path()); names = sorted(z.namelist())
    assert "dataset/metadata.csv" in names and "dataset/3/00000000-0000-4000-8000-000000000003.png" in names, names
    assert "dataset/4/00000000-0000-4000-8000-000000000014.jpg" in names and "dataset/originals/4/00000000-0000-4000-8000-000000000014.jpg" in names, names
    assert z.read("dataset/3/00000000-0000-4000-8000-000000000003.png") == PNG
    ok("ZIP export: dataset/<digit>/<id>.<ext>, metadata.csv, originals only because the box was ticked")

    page.screenshot(path="/tmp/e2e_admin.png", full_page=True)
    assert not errors, errors
    ok("no uncaught page errors")
    b.close()
print("ADMIN E2E OK")
