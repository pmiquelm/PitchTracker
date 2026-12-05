"""Sign in to BSM with BSM_EMAIL / BSM_PASSWORD and download scoresheet PDFs.

Usage: python3 bsm_fetch.py OUTDIR URL [URL ...]
Each PDF is saved as OUTDIR/<last path segment>.pdf. Credentials are never printed.
"""
import html, http.cookiejar, os, re, ssl, sys, urllib.parse, urllib.request

BASE = "https://bsm.baseball-softball.de"
ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE") or "/root/.ccr/ca-bundle.crt")
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(
    urllib.request.ProxyHandler(), urllib.request.HTTPSHandler(context=ctx),
    urllib.request.HTTPCookieProcessor(jar))
opener.addheaders = [("User-Agent", "Mozilla/5.0 (scoresheet-fetch)")]


def sign_in():
    page = opener.open(BASE + "/user/sign_in").read().decode("utf-8", "replace")
    token = html.unescape(re.search(r'name="authenticity_token" value="([^"]+)"', page).group(1))
    data = urllib.parse.urlencode({
        "utf8": "✓", "authenticity_token": token,
        "user[email]": os.environ["BSM_EMAIL"], "user[password]": os.environ["BSM_PASSWORD"],
        "user[remember_me]": "0", "commit": "Anmelden"}).encode()
    r = opener.open(BASE + "/user/sign_in", data)
    if r.geturl().rstrip("/").endswith("/user/sign_in"):
        sys.exit("sign-in failed (still on the sign-in page)")
    print("signed in")


def fetch(url, outdir):
    r = opener.open(url)
    body, ctype = r.read(), r.headers.get("Content-Type", "")
    if not body.startswith(b"%PDF"):
        print(f"NOT A PDF ({ctype}, landed on {r.geturl()}): {url}")
        return
    name = urllib.parse.urlparse(url).path.rstrip("/").split("/")[-1]
    name = name if name.endswith(".pdf") else name + ".pdf"
    with open(os.path.join(outdir, name), "wb") as f:
        f.write(body)
    print(f"ok {len(body)//1024} KB {name}")


if __name__ == "__main__":
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    sign_in()
    for u in sys.argv[2:]:
        fetch(u, outdir)

