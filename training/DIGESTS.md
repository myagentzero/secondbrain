# Can a local model write the digest? (Echo Dot 2nd gen, 2026-11-28)

Benchmark: `training/bench_digest.py` (run on the Echo by `training/bench_digest.sh <gguf> <label>`) asks for three digest sections from example data shaped like the real
daily/weekly context: watchOutFor (what's overdue/stuck), smallWin (one completed thing),
pattern (one trend vs. the average). Each output was graded by hand against the data.

| Model | Prompt | RAM (RSS) | Fits beside the classifier? | Gen speed | Time / section | Correct |
|---|---|---|---|---|---|---|
| SmolLM2-135M-Instruct Q8_0 | plain | 186 MB | yes (45 MB left) | 13-18 t/s | 5-11 s | 0/3 |
| SmolLM2-135M-Instruct Q8_0 | 1-shot | 188 MB | yes | 1-13 t/s | 8-24 s | 0/3 |
| SmolLM2-360M-Instruct Q4_0 | plain | 340 MB | **no - OOM-killed** | 8-10 t/s | 10-12 s | 1/3 |
| SmolLM2-360M-Instruct Q4_0 | 1-shot | 334 MB | **no - OOM-killed** | 7-8 t/s | 15-17 s | 1/3 |

Overall 2/12 correct. Failure modes, all fluent and confident:
- echoed the input; nonsense ("you completed COMPLETED TASKS only")
- mixed two items into one ("catalog modernization for MBR overdue")
- claimed something was completed that wasn't
- copied the worked example's numbers or names into the answer ("Reserve credit renewal for api.example")
- swapped metrics (reported tasks-completed as captures, and the trend backwards)

The checks a fallback could run (sentence count, "you", unknown capitalised words, unknown
numbers) passed 5 of the 10 wrong answers, so a validator can't reliably catch them.

Memory: the 360M model only loads with the classifier stopped (MemAvailable 359 MB -> 106 MB);
with the classifier running it was OOM-killed during load.

Decision: digests are rule-based. The local model is kept for one-word classification, where it
is constrained by a grammar and scored by probability.
