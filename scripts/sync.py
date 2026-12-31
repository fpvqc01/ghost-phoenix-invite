#!/usr/bin/env python3
"""Copie la vue invitée publique et l'adapte à GitHub Pages."""
import json, posixpath, re, sys, time
import urllib.error, urllib.parse, urllib.request
from pathlib import Path

SOURCE = "https://ghost-phoenix-invite.apps.grok.bot"
HOST = urllib.parse.urlsplit(SOURCE).netloc
PUBLIC = "https://fpvqc01.github.io/ghost-phoenix-invite/"
TEXT = {".html", ".css", ".js", ".mjs", ".webmanifest", ".json", ".svg"}
BINARY = {".woff", ".woff2", ".ttf", ".otf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".avif"}
STATE = ".github/mirrored-files.json"
EXT = r"(?:webmanifest|css|m?js|svg|woff2?|ttf|otf|png|jpe?g|webp|gif|ico|avif|json)"
REF = re.compile(
    r"""(?P<q>["'(])(?P<ref>(?:https?://""" + re.escape(HOST) +
    r"""/|//""" + re.escape(HOST) + r"""/|/|\./|\.\./|[A-Za-z0-9_-])[^"'()\s<>]*?\.""" +
    EXT + r"""(?:\?[^"'()\s<>#]*)?(?:\#[^"'()\s<>]*)?)(?P<end>["')])""", re.I)
BRAND = re.compile("grok", re.I)

def download(path):
    url = SOURCE + "/" + urllib.parse.quote(path, safe="/%")
    last = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "GhostPhoenixMirror/1.0", "Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=30) as r:
                final = urllib.parse.urlsplit(r.geturl())
                if final.scheme != "https" or final.netloc != HOST:
                    raise RuntimeError("Redirection inattendue")
                data = r.read(20 * 1024 * 1024 + 1)
                if len(data) > 20 * 1024 * 1024:
                    raise RuntimeError("Fichier trop volumineux : " + path)
                return data, r.headers.get_content_type()
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404, 410):
                raise
            last = e
        except (urllib.error.URLError, TimeoutError) as e:
            last = e
        if attempt < 2:
            time.sleep(2 ** attempt)
    raise RuntimeError("Téléchargement impossible : " + path) from last

def resolve(ref, current):
    ref = ref.replace("&amp;", "&")
    u = urllib.parse.urlsplit(ref)
    if (u.scheme or u.netloc) and u.netloc != HOST:
        return None
    path = urllib.parse.unquote(u.path)
    joined = path if path.startswith("/") else "/" + posixpath.join(posixpath.dirname(current), path)
    p = posixpath.normpath(joined).lstrip("/")
    if not p or p == "api" or p.startswith("api/"):
        return None
    parts = p.split("/")
    if "\\" in p or any(x.startswith(".") for x in parts) or parts[0] == "scripts":
        raise RuntimeError("Chemin non autorisé : " + ref)
    if BRAND.search(p):
        raise RuntimeError("Nom de fichier indésirable")
    if posixpath.splitext(p)[1].lower() not in TEXT | BINARY:
        return None
    return p

def relative(p, current):
    r = urllib.parse.quote(posixpath.relpath(p or ".", posixpath.dirname(current) or "."), safe="/")
    return r if r.startswith(".") else "./" + r

def clean(text):
    text = re.sub(r"(?:https?:)?//" + re.escape(HOST) + r"/?", PUBLIC, text, flags=re.I)
    return re.sub(r"grok[\s_-]*bot|grok", "Ghost Phoenix", text, flags=re.I)

def protect(text, fn):
    pattern = "(" + re.escape(SOURCE) + r"""/api/[^"'\s<>)]*)"""
    return "".join(x if i % 2 else fn(x) for i, x in enumerate(re.split(pattern, text)))

SECRETS = [
    r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----",
    r"\bgh[pousr]_[A-Za-z0-9]{30,}\b",
    r"\bgithub_pat_[A-Za-z0-9_]{30,}\b",
    r"\bAKIA[0-9A-Z]{16}\b",
    r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b",
    r"\bsk-[A-Za-z0-9_-]{24,}\b",
    r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b",
    r"""(?i)\b(?:api[_-]?key|secret|password|passwd|bridge[_-]?token|access[_-]?token|auth[_-]?token)\s*[:=]\s*["'][^"'\s]{8,}["']""",
]

def transform(current, text):
    ext = posixpath.splitext(current)[1].lower()
    def ref_sub(line_or_text):
        def sub(m):
            ref = m.group("ref")
            p = resolve(ref, current)
            if not p:
                return m.group(0)
            old = m.group(0)
            u = urllib.parse.urlsplit(ref.replace("&amp;", "&"))
            new = relative(p, current)
            if u.query:
                new += "?" + u.query
            if u.fragment:
                new += "#" + u.fragment
            return m.group("q") + new + m.group("end")
        return REF.sub(sub, line_or_text)

    if ext == ".webmanifest":
        obj = json.loads(text)
        def walk(o):
            if isinstance(o, dict):
                for k, v in o.items():
                    if k == "src" and isinstance(v, str):
                        p = resolve(v, current)
                        if p:
                            o[k] = relative(p, current)
                    elif k == "url" and isinstance(v, str) and v.startswith("/") and not v.startswith("//"):
                        o[k] = relative(v.lstrip("/"), current)
                    else:
                        walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(obj)
        obj.update(name="Ghost Phoenix Trading App", start_url="./", scope="./")
        if "id" in obj:
            obj["id"] = "./"
        return clean(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")

    if ext == ".html":
        text = re.sub(r"<!--.*?-->", lambda m: "" if BRAND.search(m.group(0)) else m.group(0), text, flags=re.S)
        text = re.sub(r"<base\b[^>]*>\s*", "", text, flags=re.I)
        text = re.sub(r"(<meta\b[^>]*>)", lambda m: meta(m.group(1)), text, flags=re.I)
        # Les autres liens absolus locaux deviennent relatifs au sous-chemin.
        def root_link(m):
            attr, q, path = m.group(1), m.group(2), m.group(3)
            if path.startswith("//") or re.search(r"\." + EXT + r"(?:[?#].*)?$", path, re.I):
                return m.group(0)
            u = urllib.parse.urlsplit(path)
            new = relative(u.path.lstrip("/"), current)
            if u.path.endswith("/") and not new.endswith("/"):
                new += "/"
            return attr + "=" + q + new + ("?" + u.query if u.query else "") + ("#" + u.fragment if u.fragment else "") + q
        text = re.sub(r"""\b(href|src)=(["'])(/[^"']*)\2""", root_link, text, flags=re.I)
        # Retirer les empreintes devenues invalides après réécriture.
        def integrity(m):
            tag = m.group(0)
            if re.search(r"\.(?:m?js|css)(?:[?\"'])", tag):
                return re.sub(r"""\s+integrity\s*=\s*(?:"[^"]*"|'[^']*')""", "", tag)
            return tag
        text = re.sub(r"<(?:script|link)\b[^>]*>", integrity, text, flags=re.I)

    if ext in (".js", ".mjs"):
        def api(m):
            q, value = m.group(1), m.group(2)
            idx = value.index("api")
            return q + SOURCE + "/" + value[idx:] + q
        text = re.sub(r"""(["'])((?:\.{1,2}/|/)?api(?:/[^"'\s]*)?)\1""", api, text)
        bt = chr(96)
        text = re.sub(bt + r"""((?:\.{1,2}/|/)?api(?:/[^""" + bt + r"""\s]*)?)""" + bt,
                      lambda m: bt + SOURCE + "/" + m.group(1)[m.group(1).index("api"):] + bt, text)
        return protect(ref_sub(text), clean)

    text = ref_sub(text)
    text = clean(text)
    if ext == ".html":
        if not re.search(r"""<meta[^>]+http-equiv\s*=\s*["']?content-security-policy""", text, re.I):
            policy = ("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "
                      "connect-src 'self' https:; img-src 'self'; manifest-src 'self'; "
                      "base-uri 'none'; form-action 'none'")
            insert = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n<meta name="referrer" content="no-referrer">'
            if re.search(r"<meta\s+charset\s*=[^>]*>", text, re.I):
                text = re.sub(r"(<meta\s+charset\s*=[^>]*>)", lambda m: m.group(1) + "\n" + insert, text, count=1, flags=re.I)
            else:
                text = re.sub(r"(<head\b[^>]*>)", lambda m: m.group(1) + "\n" + insert, text, count=1, flags=re.I)
    return text

def meta(tag):
    content = re.search(r"""\bcontent\s*=\s*(["'])(.*?)\1""", tag, re.I | re.S)
    if not content:
        return tag
    old = content.group(2)
    new = old
    if re.search(r"""http-equiv\s*=\s*["']?content-security-policy""", tag, re.I):
        ds = [d.strip() for d in old.split(";") if d.strip()]
        out = []
        found = False
        for d in ds:
            parts = d.split()
            name = parts[0].lower()
            if name == "frame-ancestors":
                continue
            if name == "connect-src":
                found = True
                vals = [v for v in parts[1:] if v != "'none'"]
                if "*" not in vals and "https:" not in vals:
                    vals.append("https:")
                d = " ".join(["connect-src"] + vals)
            out.append(d)
        if not found:
            default = next((d.split()[1:] for d in ds if d.split()[0].lower() == "default-src"), None)
            if default is not None:
                out.append(" ".join(["connect-src"] + [v for v in default if v != "'none'"] + ["https:"]))
        new = "; ".join(out)
    elif re.search(r"""(?:property|name)\s*=\s*["'](?:og:url|twitter:url)["']""", tag, re.I):
        new = PUBLIC
    elif re.search(r"""(?:property|name)\s*=\s*["'](?:og:image(?::url|:secure_url)?|twitter:image(?::src)?)["']""", tag, re.I):
        p = resolve(old, "index.html")
        if p:
            new = PUBLIC + urllib.parse.quote(p, safe="/")
    elif re.search(r"""name\s*=\s*["']generator["']""", tag, re.I) and BRAND.search(old):
        return ""
    return tag[:content.start(2)] + new + tag[content.end(2):]

def build():
    index, ct = download("")
    if ct != "text/html" or b"<html" not in index.lower():
        raise RuntimeError("La page source n'est pas du HTML valide.")
    files = {"index.html": index}
    queue = []
    seen = {"index.html"}

    def discover(current):
        if posixpath.splitext(current)[1].lower() not in TEXT:
            return
        text = files[current].decode("utf-8-sig")
        for m in REF.finditer(text):
            p = resolve(m.group("ref"), current)
            if p and p not in seen:
                seen.add(p)
                queue.append(p)

    discover("index.html")
    seen.add("favicon.ico")
    queue.append("favicon.ico")
    while queue:
        p = queue.pop(0)
        if len(files) > 300:
            raise RuntimeError("Trop de fichiers.")
        try:
            data, ct = download(p)
        except urllib.error.HTTPError as e:
            if p == "favicon.ico" and e.code == 404 and b"favicon.ico" not in index:
                continue
            raise
        if p == "favicon.ico" and ct == "text/html" and b"favicon.ico" not in index:
            continue
        if posixpath.splitext(p)[1].lower() != ".html" and ct == "text/html":
            raise RuntimeError("Ressource invalide : " + p)
        files[p] = data
        discover(p)

    again, _ = download("")
    if again != index:
        raise RuntimeError("La page source a changé pendant la copie ; nouvel essai au prochain passage.")
    output = {}
    for p, data in files.items():
        ext = posixpath.splitext(p)[1].lower()
        if ext not in TEXT:
            output[p] = data
            continue
        text = data.decode("utf-8-sig")
        for pattern in SECRETS:
            if re.search(pattern, text):
                raise RuntimeError("Secret possible détecté dans " + p + " ; publication arrêtée.")
        result = transform(p, text)
        check = result
        if ext in (".js", ".mjs"):
            check = re.sub(re.escape(SOURCE) + r"""/api/[^"'\s<>)]*""", "", result)
        if BRAND.search(check):
            raise RuntimeError("Mention indésirable restante dans " + p)
        output[p] = result.encode("utf-8")
    if not any(p.endswith(".webmanifest") for p in output):
        raise RuntimeError("Manifeste introuvable.")
    return output

def save(root, output):
    state = root / STATE
    previous = json.loads(state.read_text(encoding="utf-8")) if state.exists() else []
    for p in set(previous) | set(output):
        target = (root / p).resolve()
        if root not in target.parents or Path(p).parts[0] in (".git", ".github", "scripts"):
            raise RuntimeError("Chemin invalide : " + p)
    for p in previous:
        if p not in output and (root / p).is_file():
            (root / p).unlink()
    for p, data in output.items():
        target = root / p
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or target.read_bytes() != data:
            target.write_bytes(data)
    state.parent.mkdir(parents=True, exist_ok=True)
    state.write_text(json.dumps(sorted(output), indent=2) + "\n", encoding="utf-8")
    (root / ".nojekyll").touch()
    print(str(len(output)) + " fichiers synchronisés.")

if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
    save(root, build())
