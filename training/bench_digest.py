"""Benchmark small models writing digest sections on the Echo (results: training/DIGESTS.md). Stdlib only.
Usage: bench.py <url> <label>   (prints JSON lines: section, seconds, tokens/s, output, checks)"""
import json, re, sys, time, urllib.request
url, label = sys.argv[1], sys.argv[2]

# Example data shaped like the real daily/weekly context (names from the user's own notes)
DAILY = """TASKS DUE:
1. Follow up on slow Reserve credit provisions (Due 2026-11-24, overdue, Status Active)
2. Submit AWS budget worksheet (Due 2026-11-30, Status Backlog)
ACTIVE PROJECTS:
1. Catalog Modernization (Status Backlog, Last Touched 2026-10-02, Next: write up domain product migration approach)
PEOPLE TO FOLLOW UP WITH:
1. Anish: discuss moving basket to its own Katana account after code freeze
2. Ketaki: finalize the root cause for the Catalog Redis cache outage
COMPLETED TASKS:
- Review the October MBR
- Approve catalog query EFD DNS cutover change request"""

WEEKLY = """CAPTURES THIS WEEK: 9 (admin 6, projects 2, people 1). Prior 4-week average: 6.
TASKS COMPLETED THIS WEEK: 3. Prior 4-week average: 5.
OPEN PROJECTS NOT TOUCHED IN 14+ DAYS: Catalog Modernization (2026-10-02), EFD onboarding task force (2026-10-15)
NEEDS REVIEW: 2 captures"""

STYLE = sys.argv[3] if len(sys.argv) > 3 else "plain"
SECTIONS = [
  ("watchOutFor", DAILY, "In one or two sentences, tell the reader what is overdue or stuck. Use only items from the data. Address the reader as \"you\"."),
  ("smallWin", DAILY, "In one sentence, name one thing the reader completed, from COMPLETED TASKS only. Address the reader as \"you\"."),
  ("pattern", WEEKLY, "In one sentence, describe one trend in this week's numbers compared with the average. Use only numbers from the data. Address the reader as \"you\"."),
]
NAMES = {"Anish", "Ketaki", "Reserve", "AWS", "Catalog", "MBR", "EFD", "Katana", "Redis"}

# "fewshot": one worked example on different data, and the answer prefixed with "You" so the
# model continues a sentence instead of deciding the format itself
EXAMPLE_DATA = """TASKS DUE:
1. Renew the TLS certificate for api.example (Due 2026-01-05, overdue, Status Active)
COMPLETED TASKS:
- Ship the pricing dashboard"""
EXAMPLES = {"watchOutFor": "You have the TLS certificate renewal for api.example overdue since 2026-01-05.",
            "smallWin": "You shipped the pricing dashboard.",
            "pattern": "You captured 4 items this week, below your average of 7."}
def ask(data, instruction, section=None):
    system = "You write short, factual digest lines from the data given. Never invent names, tasks or numbers."
    if STYLE == "fewshot":
        prompt = (f"<|im_start|>system\n{system}<|im_end|>\n"
                  f"<|im_start|>user\n<data>\n{EXAMPLE_DATA}\n</data>\n\n{instruction}<|im_end|>\n<|im_start|>assistant\n{EXAMPLES[section]}<|im_end|>\n"
                  f"<|im_start|>user\n<data>\n{data}\n</data>\n\n{instruction}<|im_end|>\n<|im_start|>assistant\nYou")
    else:
        prompt = (f"<|im_start|>system\n{system}<|im_end|>\n"
                  f"<|im_start|>user\n<data>\n{data}\n</data>\n\n{instruction}<|im_end|>\n<|im_start|>assistant\n")
    body = json.dumps({"prompt": prompt, "n_predict": 80, "temperature": 0.2, "seed": 7, "stop": ["<|im_end|>", "\n\n"], "cache_prompt": False}).encode()
    t = time.time()
    r = json.load(urllib.request.urlopen(urllib.request.Request(url + "/completion", body, {"Content-Type": "application/json"}), timeout=240))
    out = r["content"].strip()
    if STYLE == "fewshot":
        out = "You" + ("" if out[:1] in ("'", "\u2019") else " ") + out
    return out, time.time() - t, r.get("timings", {})

for name, data, instruction in SECTIONS:
    try:
        out, secs, tm = ask(data, instruction, name)
    except Exception as e:
        print(json.dumps({"model": label, "section": name, "error": str(e)}), flush=True); continue
    caps = set(re.findall(r"\b[A-Z][A-Za-z]+\b", out)) - {"You", "Your", "The", "This", "In", "One", "It", "A", "An", "I"}
    invented = sorted(w for w in caps if w not in data)
    nums_invented = sorted(n for n in re.findall(r"\d+", out) if n not in data)
    print(json.dumps({"model": label, "style": STYLE, "section": name, "seconds": round(secs, 1),
                      "prompt_tps": round(tm.get("prompt_per_second", 0), 1), "gen_tps": round(tm.get("predicted_per_second", 0), 1),
                      "output": out, "invented_words": invented, "invented_numbers": nums_invented,
                      "second_person": bool(re.search(r"\byou(r)?\b", out, re.I)), "one_or_two_sentences": len(re.findall(r"[.!?](\s|$)", out)) <= 2}), flush=True)
