# Amazon Echo Dot 2nd Gen (RS03QR) — Custom Firmware Guide

Turn a $2 thrift-store Echo Dot into a self-hosted Linux appliance running postmarketOS (Nura),
a fine-tuned local classifier, and the secondbrain Node.js app.

> **Model clarification**: RS03QR is the **Echo Dot 2nd Gen** (codename "biscuit"), not the
> full-size Echo 2nd Gen (XC56PY / "radar"). Both use the same SoC and unlock, but the Dot has an
> external micro-USB port (no soldering needed for USB).

> **What this guide reflects.** It was rewritten on 2026-11-28 after doing the whole process on a
> real Dot. Every command, number and benchmark below comes from that unit unless marked otherwise.
> An earlier version recommended TECHO5; see [Why postmarketOS and not TECHO5](#why-postmarketos-and-not-techo5).

---

## Table of Contents

1. [Hardware Overview](#1-hardware-overview)
2. [Before You Start — Critical Warnings](#2-before-you-start--critical-warnings)
3. [Tools & Materials Needed](#3-tools--materials-needed)
4. [Unlocking the Bootloader (firebreak)](#4-unlocking-the-bootloader-firebreak)
5. [Installing postmarketOS (Nura)](#5-installing-postmarketos-nura)
6. [First Boot and Setup](#6-first-boot-and-setup)
7. [Post-Install: Make It a Headless Server](#7-post-install-make-it-a-headless-server)
8. [Running a Quantized LLM](#8-running-a-quantized-llm)
9. [The secondbrain Local Classifier](#9-the-secondbrain-local-classifier)
10. [Deploying secondbrain](#10-deploying-secondbrain)
11. [Realistic Expectations & Limitations](#11-realistic-expectations--limitations)
12. [Alternatives: TECHO5 and LibreEcho](#12-alternatives-techo5-and-libreecho)
13. [Recovery and Going Back](#13-recovery-and-going-back)
14. [References & Community](#14-references--community)

---

## 1. Hardware Overview

| Component       | Spec                                                        |
|-----------------|-------------------------------------------------------------|
| **Model**       | Amazon Echo Dot 2nd Gen (RS03QR), codename "biscuit"        |
| **SoC**         | MediaTek MT8163V                                            |
| **CPU**         | Quad-core ARM Cortex-A53 @ 1.3 GHz (ARMv8.0-A, aarch64)     |
| **CPU features**| `fp asimd aes pmull sha1 sha2 crc32` — NEON yes, **no dot-product** |
| **RAM**         | **512 MB** LPDDR3 (468 MB visible to Linux)                 |
| **Storage**     | 4 GB eMMC                                                   |
| **WiFi**        | 802.11a/b/g/n dual-band (MediaTek MT6625LN combo chip)      |
| **Bluetooth**   | 4.1 EDR/LE                                                  |
| **Audio**       | TI DAC/ADCs, 7-mic array                                    |
| **Power**       | 5V / 2A via micro-USB                                       |
| **USB**         | Micro-USB (external, OTG capable)                           |

The MT8163 is the same SoC as Amazon Fire HD 8 tablets (6th/7th gen).

Sources: [DevIWiki](https://deviwiki.com/wiki/Amazon_Echo_Dot_(RS03QR)), [TechInfoDepot](https://techinfodepot.shoutwiki.com/wiki/Amazon_Echo_Dot_(RS03QR))

---

## 2. Before You Start — Critical Warnings

1. **DO NOT connect a stock Echo to WiFi or set it up in the Alexa app.** Amazon can push an OTA
   update to a build the unlock doesn't support. Keep it offline until it is unlocked.

2. **512 MB RAM.** The single hard constraint for everything that follows.

3. **Back up before every step that writes.** This guide takes three separate backups (firebreak,
   postmarketOS, and your PC copies). The postmarketOS backup is the only way back to Fire OS.

4. **Use a data cable, plugged straight into the PC.** No hub or dock. Charge-only cables don't
   enumerate at all.

5. **The postmarketOS install repartitions the eMMC and erases Fire OS.** Going back to stock is
   possible but the project says it hasn't been tested end to end.

---

## 3. Tools & Materials Needed

### Hardware
- Micro-USB **data** cable
- Linux PC (tested on Linux Mint 22 / Ubuntu 24.04 base)
- A phone or laptop with WiFi (for first-boot setup)
- An NVIDIA GPU with ~4 GB free if you want to fine-tune your own model (Section 9). Tested on an RTX 3060 12 GB.

### Host setup (Debian/Ubuntu/Mint)

```bash
sudo apt install adb fastboot libusb-1.0-0 curl
curl -LsSf https://astral.sh/uv/install.sh | sh       # uv runs firebreak from PyPI

# udev rules from the firebreak README, so no sudo is needed for USB
sudo groupadd -f plugdev
sudo tee /etc/udev/rules.d/51-echo-dot.rules >/dev/null <<'EOF'
SUBSYSTEM=="usb", ATTR{idVendor}=="1949", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="4ee2", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="d001", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="0bb4", ATTR{idProduct}=="0c01", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", ATTR{idProduct}=="0003", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", ATTR{idProduct}=="201c", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="tty", ATTRS{idVendor}=="0e8d", ATTRS{idProduct}=="0003", MODE="0660", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="tty", ATTRS{idVendor}=="1949", ATTRS{idProduct}=="2007", MODE="0660", GROUP="plugdev", TAG+="uaccess"
EOF
sudo udevadm control --reload && sudo udevadm trigger
sudo usermod -aG plugdev "$USER"        # then log out and back in
```

> The rules in older guides only list vendor IDs `0bb4`, `18d1` and `0e8d`. They miss Amazon's
> own vendor ID (`1949`) and the bootrom serial port, so use the list above.

**ModemManager** can grab the MediaTek bootrom serial port. If the unlock can't hold the bootrom:
`sudo systemctl stop ModemManager` (it comes back on reboot).

### Projects used

| Project | Purpose | URL |
|---------|---------|-----|
| **firebreak** | One-command bootloader unlock + full eMMC backup | https://github.com/bboe/firebreak |
| **pmaports-biscuit** (jonasradke fork) | postmarketOS / Nura for the Dot, TWRP installer zips | https://github.com/jonasradke/pmaports-biscuit |
| **llama.cpp** | Local LLM inference (packaged in Alpine edge) | https://github.com/ggml-org/llama.cpp |
| **SmolLM2** | Small language models (135M / 360M) | https://huggingface.co/HuggingFaceTB |

---

## 4. Unlocking the Bootloader (firebreak)

firebreak wraps Rortiz2's amonet unlock for the Dot into one command. It reads the Dot's
bootloader itself and picks the route; a stopped run picks up where it left off.

### 4a. Unlock

Run it **in your own terminal**, not in the background: it asks you to unplug, hold buttons and
confirm each write.

```bash
uvx firebreak@latest unlock
```

- When asked, hold the **Action button** while plugging in. The ring goes green (preloader), then
  white (TWRP).
- A stock Dot only appears on USB for ~2 seconds while booting (`0e8d:2000 MT65xx Preloader`);
  firebreak catches that window.
- With no target, it installs **rooted Fire OS 6 build 8349** with amonet v2 and TWRP. That is
  what the postmarketOS installer needs.

### 4b. Verify

```bash
adb devices -l                      # product:biscuit_puffin
adb shell whoami                    # root
adb shell getprop ro.build.version.name   # Fire OS 6.5.7.5 (NS6575/8349)
```

### 4c. Back up the eMMC and your ADB key

```bash
cp ~/.android/adbkey ~/.android/adbkey.backup
cp ~/.android/adbkey.pub ~/.android/adbkey.pub.backup

uvx firebreak@latest backup ~/echo-setup/backup-<serial>
```

The backup restarts the Dot into TWRP, reads every partition (about 4 minutes) and writes
`backup.json`. Partitions that match an OTA are recorded by name, so it took only 287 MiB. The
RPMB can't be read from TWRP and isn't included. Restore with
`uvx firebreak@latest restore <dir>`.

---

## 5. Installing postmarketOS (Nura)

postmarketOS was renamed **Nura** in September 2026; it's the same project, still Alpine-based.
The Dot isn't an official Nura device; it uses the community port
[jonasradke/pmaports-biscuit](https://github.com/jonasradke/pmaports-biscuit), a fork of
liamtw22/pmaports-biscuit with CI-built releases and its own signed package feed.

**What you get:** a mainline-based **7.0-rc6 kernel running 64-bit (aarch64)**, all 4 cores,
~470 MB usable RAM, OpenSSH with a normal user account, a web settings page, WiFi, Bluetooth
speaker, the 7-mic array, light ring, buttons, and an optional Home Assistant voice assistant and
Music Assistant speaker.

**Status:** experimental, developed on two units. The kernel is a release-candidate fork.

### 5a. Download and verify the release

```bash
mkdir -p ~/echo-setup/pmos && cd ~/echo-setup/pmos
B=https://github.com/jonasradke/pmaports-biscuit/releases/download/v1.6-jr
for f in SHA256SUMS amazon-biscuit-backup.zip amazon-biscuit-restore.zip \
         amazon-biscuit-stock-restore.zip pmos-amazon-biscuit-v1.6-jr.zip; do
  curl -fsSLO $B/$f
done
sha256sum -c --ignore-missing SHA256SUMS      # every line must say OK
```

Use the newest release; v1.6-jr was current on 2026-11-28.

### 5b. Boot into TWRP

From the rooted Fire OS: `adb reboot recovery`. Or unplug, hold **Volume Up**, and plug back in.
`adb devices` should show the Dot as `recovery`.

### 5c. Back up what's unique to this Echo

```bash
adb push amazon-biscuit-backup.zip /tmp/
adb shell twrp install /tmp/amazon-biscuit-backup.zip
```

It must report all of these, or stop (Fire OS 6 isn't installed):

```
  firmware: 4 file(s)
  fireos6: 4 file(s)
  speaker: 1 file(s)
  earcons: 67 file(s)
  ring animations: 265 file(s)
```

> The project tested Fire OS 6.5.7.4 (NS6574). firebreak's default **8349 (6.5.7.5) works**: the
> backup found every firmware file on it.

Copy it off the Dot, check it, then mark it copied (the installer refuses to run until you do):

```bash
adb pull /sdcard/biscuit-backup
cp -a biscuit-backup ~/echo-setup/pmos-biscuit-backup-$(date +%F)     # a second copy
(cd biscuit-backup/<serial> && sha256sum -c --quiet SHA256SUMS && echo OK)
adb shell touch /sdcard/biscuit-backup/<serial>/COPIED
```

**Keep this folder.** It holds the factory calibration and is the only way back to Fire OS.

### 5d. Install

```bash
adb push pmos-amazon-biscuit-v1.6-jr.zip /tmp/
adb shell twrp install /tmp/pmos-amazon-biscuit-v1.6-jr.zip
```

About 5 minutes. **Don't unplug.** It merges Fire OS's system/cache/userdata into one partition,
writes postmarketOS (853 MiB), stores your firmware in the settings partition, and writes the boot
image to both slots. amonet and TWRP are left alone. It ends with `postmarketOS is installed.`

```bash
adb pull /tmp/biscuit-install.txt /tmp/biscuit-install.log .     # keep the logs
adb reboot
```

---

## 6. First Boot and Setup

About 90 seconds after rebooting, the Echo opens an **open** WiFi network `biscuit-XXXX` and
chimes.

1. Join `biscuit-XXXX` from a phone; the setup page opens (or browse to `http://192.168.4.1/`).
2. Create your account (username + strong password), region and device name.
3. Press **Play a sound on the device**, confirm, then choose your WiFi network. Network names are
   case-sensitive (`Pathfinder` is not `pathfinder`). Prefer 5 GHz: Bluetooth audio starves
   2.4 GHz WiFi on this shared radio.
4. **Optional extras:** skip both (voice assistant ~120 MB, music speaker ~65 MB) if you don't run
   Home Assistant.
5. Press **Connect**.

Until setup finishes the default account is `user` / `147147`, usable only over USB networking.
Finish setup promptly.

Then from your PC:

```bash
# Settings page: http://<name>.local:8080 (sign in with your account). Add your SSH key there,
# or: ssh-copy-id -i ~/.ssh/id_ed25519_echo.pub <user>@<echo-ip>
ssh <user>@<echo-ip>
uname -m                        # aarch64
cat /sys/devices/system/cpu/online   # 0-3
```

The OS was replaced, so the SSH host key changes: remove the old one with `ssh-keygen -R <ip>`.
A `~/.ssh/config` entry saves typing:

```
Host echobrain
    HostName 192.168.1.x
    User admin
    IdentityFile ~/.ssh/id_ed25519_echo
    IdentitiesOnly yes
```

Reserve the Echo's IP in your router. mDNS (`<name>.local`) may take a few minutes to appear.

---

## 7. Post-Install: Make It a Headless Server

### 7a. What's already done for you

- **zram swap** (`postmarketos-zram-swap`, ~700 MB compressed) is on by default. No swap file needed.
- **sudo** works for your account, without a password.
- **chronyd** keeps time over NTP. The clock starts at 2010 after power loss until it syncs, so
  HTTPS and package updates fail for the first minute after a cold boot.
- Packages you install with `apk` persist across updates (unlike TECHO5).

### 7b. Free memory by turning off what you don't use

About 20 Python services drive the speaker features, each 10–40 MB. Without Home Assistant,
turning off Bluetooth, the microphones and the light sensor took available memory from
**~237 MB to ~340 MB**.

```bash
L="biscuit-btcall biscuit-btcast biscuit-btproxy biscuit-btring biscuit-btvolume biscuit-btaudio
   biscuit-btid bluealsa bluetooth biscuit-direction biscuit-mic-pump biscuit-mic-hub
   biscuit-mic-coeff biscuit-als biscuit-timesync"
echo $L | sudo tee /root/echo-disabled-services.txt
for s in $L; do sudo rc-service $s stop; sudo rc-update del $s default; done
```

Keep `biscuit-settings` (the update page), `biscuit-ring` (the only status light), the audio stack
and `chronyd`. `biscuit-timesync` only adds Home Assistant as a fallback time source, so it's safe
to drop when chronyd is syncing. Re-enable any service with
`sudo rc-update add <svc> default && sudo rc-service <svc> start`.

### 7c. Updates

Use the project's update job, not bare `apk upgrade`: it installs the matching boot image and
holds back a `boot-deploy` version that would break booting.

```bash
sudo biscuit-pkgjob.sh update device-amazon-biscuit   # this Echo's own release
sudo biscuit-pkgjob.sh sysupdate                       # all system packages
sudo reboot                                            # when it says "Restart to finish"
```

Or press **Update** on the settings page. Updates didn't re-enable the services turned off above.

### 7d. Filesystem gotcha

On this port **`/opt` is the 16 MB settings partition** (`/dev/mmcblk0p9`). Don't put models or
apps there; it fills instantly. Use `/srv` or `/var/lib` on the 3.3 GB root filesystem.

### 7e. Tailscale

The kernel has `CONFIG_TUN` and `/dev/net/tun`, and Alpine edge packages `tailscale`, so it should
work as on any Alpine box (`sudo apk add tailscale && sudo rc-update add tailscale`). Not yet tested on this unit.

---

## 8. Running a Quantized LLM

### 8a. Install llama.cpp

No cross-compiling needed: Alpine edge packages llama.cpp for aarch64.

```bash
sudo apk add llama-bench llama-cli llama-server llama-completion llama-quantize
```

It loads the `libggml-cpu-armv8.0` backend automatically, which matches the Cortex-A53.
There's no `curl` on the image (use `wget`), so download models on your PC and `scp` them over.

### 8b. Benchmark (llama-bench, measured on this Dot)

SmolLM2 Instruct GGUFs from `bartowski/SmolLM2-*-Instruct-GGUF`, `-p 128 -n 64`, tokens/s:

| Model | Quant | Size | Threads | Prompt t/s | Generate t/s |
|---|---|---|---|---|---|
| SmolLM2-135M | Q4_0 | 86 MiB | 3 | 76.4 | **29.3** |
| SmolLM2-135M | Q4_0 | 86 MiB | 4 | 72.8 | 19.4 |
| SmolLM2-135M | Q8_0 | 136 MiB | 3 | 63.5 | 25.2 |
| SmolLM2-135M | Q4_K_M | 99 MiB | 3 | 27.8 | 14.4 |
| SmolLM2-360M | Q4_0 | 217 MiB | 3 | 29.8 | **12.4** |
| SmolLM2-360M | Q4_K_M | 256 MiB | 3 | 11.6 | 5.4 |

That's 3–5× faster than older estimates for this hardware. What matters:

- **Use 3 threads, not 4.** The 4th core competes for memory bandwidth; 4 threads were 25–35% slower.
- **Use Q4_0 or Q8_0, not Q4_K_M.** llama.cpp repacks Q4_0 into an ARM-optimised layout; K-quants
  have no fast ARMv8.0 path and run 2–2.5× slower.
- **Heat:** sustained runs reach ~67 °C and clock down from 1.3 to ~1.05 GHz. Give it airflow.

### 8c. What these models can and can't do

Tested on real prompts from the secondbrain data:

| Task | Result |
|---|---|
| Free-form classification (base models, plain prompt) | **Fails.** 135M rambled; 360M answered "Work" for everything |
| One-word classification, **fine-tuned** + grammar-constrained (Section 9) | **Works.** ~74% on held-out notes, 0.3–0.8 s per answer |
| Writing digest text (summaries, "what's overdue", trends) | **Fails.** 2 of 12 sections correct, fluent but wrong (see below) |

Digest-writing benchmark (135M Q8_0 and 360M Q4_0, plain and one-shot prompts, graded by hand):
the models echoed the input, claimed unfinished work was done, merged two items into one, copied
the worked example's names into the answer, and swapped metrics. Simple validators (sentence count,
"you", unknown names or numbers) passed half of the wrong answers. **The 360M model was OOM-killed
loading beside the classifier**; it only loads with the classifier stopped (359 MB → 106 MB free).

**Rule of thumb:** on 512 MB, use the LLM only where its output is constrained to a fixed set of
answers. Build everything else (dates, spelling, summaries) with deterministic code.

### 8d. Quantization quality

For a fine-tuned 135M classifier, **Q4_0 destroyed accuracy** (74% → 62%; the top label's
probability fell from 99.8% to 63% on the same prompt). **Q8_0 matched full precision** to three
decimals. Requantizing from Q8_0 is refused (`requantizing from type q8_0 is disabled`), so
quantize from an F16 GGUF.

---

## 9. The secondbrain Local Classifier

secondbrain's capture classifier (admin / projects / people) was moved from Claude Haiku to a
SmolLM2-135M fine-tuned on the user's own Notion Inbox Log. Scripts live in the secondbrain repo
under `training/` (see `training/README.md` there).

### 9a. Train (on the PC, GPU)

```bash
node training/export-notion.js . training/data/inbox.jsonl          # Notion -> JSONL
python -I training/prep.py training/data/inbox.jsonl training/data   # stratified 80/20 split
python -I training/cv.py training/data HuggingFaceTB/SmolLM2-135M-Instruct 6    # 5-fold CV
python -I training/train.py training/data HuggingFaceTB/SmolLM2-135M-Instruct training/ckpt-final 6 --all
python training/llama.cpp/convert_hf_to_gguf.py training/ckpt-final --outtype q8_0 \
       --outfile training/secondbrain-135m-q8_0.gguf
```

Training the 135M model takes about a minute on an RTX 3060. The 360M model needs `BS=4 ACCUM=2`
to fit in 12 GB.

### 9b. Serve (on the Echo, at boot)

Alpine's llama-server package ships an OpenRC service:

```bash
sudo adduser -S -D -H -h /var/lib/llama-server -s /sbin/nologin -G llama-server llama-server  # if missing
sudo install -o llama-server -g llama-server -m 644 secondbrain-135m-q8_0.gguf /var/lib/llama-server/models/
echo 'command_args="-m /var/lib/llama-server/models/secondbrain-135m-q8_0.gguf --host 127.0.0.1 --port 8090 -t 3 -c 1024 -np 1 --no-webui"' \
  | sudo tee /etc/conf.d/llama-server
sudo rc-update add llama-server default && sudo rc-service llama-server start
```

It listens on localhost only, uses ~66 MB, and answers in 0.3–0.8 s (about 5 s for the first
request after a restart). The app calls `/completion` with a GBNF grammar
(`root ::= "admin" | "projects" | "people"`) and reads the label's probability from
`top_logprobs` as its confidence; below 0.6 the capture goes to Needs Review.

### 9c. Results so far (193–194 notes)

| | Accuracy |
|---|---|
| TF-IDF + logistic regression baseline, 5-fold CV | ~70% |
| SmolLM2-135M fine-tuned, 5-fold CV | 68–69% |
| SmolLM2-360M fine-tuned, 5-fold CV | 69% (no better, and too big to serve) |
| 135M Q8_0 on the Echo, 39 held-out notes | 74% (82% on the 85% it's ≥0.8 sure of) |

The data limits accuracy more than the model: `people` has only 8 examples, and the same phrasing
("Follow up on…") is labelled admin 24 times and projects 7 times. **Rewriting the notes with an
LLM made it 2–3 points worse** (paired comparison, `training/cv_compare.py`): short rewrites remove
the cues that separate categories, and real Slack captures aren't rewritten. Train on text as typed.

---

## 10. Deploying secondbrain

Node is in Alpine: `sudo apk add nodejs npm` (Node 26 on Alpine edge; secondbrain needs ≥22).

```bash
sudo mkdir -p /srv/secondbrain && sudo chown $USER /srv/secondbrain
# copy the repo (git clone, or tar from your PC) into /srv/secondbrain, then:
cd /srv/secondbrain && npm ci --omit=dev
# copy credentials.json and token.json from your current machine
```

In `credentials.json`:

```json
"localModel": { "baseUrl": "http://127.0.0.1:8090", "timeoutMs": 15000 },
"spelling":   { "maxWords": 80000 }
```

What changed in secondbrain for this hardware (branch `local-classifier`; the spelling and date
parts are also on `main`):

- **Text cleanup without an LLM.** Captures are spell-checked with a SymSpell index over an 80k-word
  frequency dictionary (~125 MB RAM; `spelling.maxWords: 40000` halves it), capitalised, and Slack
  entities decoded before saving. Corrections never learn from captures; work vocabulary is a
  hand-curated list, and capitalised words (names) are never "fixed" to dictionary words.
- **Due dates with chrono-node**, day-specific phrases only ("before Friday", "09/04/2026", "by 12-5").
- **Local classification** as in Section 9; if the Echo doesn't answer, the capture goes to Needs Review.
- **Daily/weekly runs** pick tasks by rule, create Google Tasks whose description is exactly the
  Notion record's name (so completed tasks close their records by exact match, no LLM), and post a
  **rule-based** Slack digest in the old Claude layout (Section 8c is why it's not model-written).
- **Locale gotcha:** Alpine's Node has English-US locale data only, so
  `toLocaleDateString('en-CA')` returns `9/4/2026`, not `2026-09-04`. secondbrain uses
  `Intl.DateTimeFormat#formatToParts` instead.

Memory budget measured on the Echo with the speaker services trimmed:

| | RAM |
|---|---|
| OS + remaining services | ~130 MB |
| llama-server + 135M Q8_0 classifier | ~66 MB |
| secondbrain (Node + spelling index) | ~130 MB |
| **Free** | **~200 MB** + zram |

Run secondbrain as an OpenRC service (`/etc/init.d/secondbrain` with `supervisor=supervise-daemon`,
`command=/usr/bin/node`, `command_args=/srv/secondbrain/src/index.js`,
`directory=/srv/secondbrain`, `need net`, `after llama-server`).

---

## 11. Realistic Expectations & Limitations

### What works well
- **64-bit Linux with all 4 cores** on postmarketOS, normal Alpine packages, SSH, updates
- **llama.cpp from apk**, 25–29 tok/s for 135M and 12 tok/s for 360M
- **A fine-tuned, grammar-constrained classifier**: fast, private, good enough with a review fallback
- **Always-on home server**: ~3 W, silent, small

### What's hard
- **512 MB RAM.** One small model at a time; 360M doesn't fit beside anything else
- **Free-form generation.** Models this size can't write reliable summaries
- **Experimental kernel** (7.0-rc fork, developed on two units)
- **No dot-product instructions** (ARMv8.0), so quantized inference is slower than newer ARM boards
- **The clock resets to 2010** after power loss until NTP syncs

### Honest assessment

| Goal | Feasibility | Notes |
|------|-------------|-------|
| Run Linux | **Easy** | firebreak + postmarketOS zips, about an hour |
| Run secondbrain | **Straightforward** | Fits with ~200 MB to spare |
| One-word classification on-device | **Good** | Fine-tune + grammar + confidence threshold |
| Write digests with an on-device LLM | **Not practical** | 2/12 correct; use rules |
| Replace Claude entirely | **Yes, with rules** | Model only where output is constrained |
| Always-on server | **Excellent** | The ideal use case |

---

## 12. Alternatives: TECHO5 and LibreEcho

### Why postmarketOS and not TECHO5

[TECHO5-dot](https://github.com/HuskerMinion/techo5-dot) was tried first on this unit and works
well for what it's built for: a Home Assistant voice satellite with signed A/B updates and a rescue
mode. It was replaced because:

- **It's 32-bit.** Fire OS 6 boots a 32-bit 3.18 kernel, so TECHO5's userspace is armv7. That rules
  out llama.cpp's aarch64 fast paths. (Fire OS 5 had a 64-bit kernel, but amonet v2 no longer boots
  it.) Its optional Linux 6.1 kernel is for the full-size Echo only, and also 32-bit.
- **Only 3 of 4 cores came online.**
- **It's an appliance image.** The root filesystem is replaced on every update, so packages and
  config must be reinstalled from `/data/techo5-linux/rc.local`, and SSH is controlled from a Home
  Assistant switch. Running it headless needed workarounds (an always-on dropbear and a "server
  mode" that stopped the voice daemon after the boot health check).

If you *do* run Home Assistant and want a voice satellite, TECHO5 is the more proven choice: its
installer (`python3 tools/install-dot.py --dry-run` first) works from firebreak's 8349 build, and
the Wi-Fi can be set over the USB console with `tools/set-wifi.py`.

### LibreEcho

[LibreEcho](https://github.com/aslater3/LibreEcho) / [libreecho.org](https://libreecho.org/) is a
standalone Linux 6.1 system with C daemons and a web control center. Not tested on this unit.

---

## 13. Recovery and Going Back

| Situation | What to do |
|---|---|
| postmarketOS install stopped part-way | In TWRP, run `amazon-biscuit-stock-restore.zip`, then reflash Fire OS 6 |
| Want Fire OS back | `amazon-biscuit-stock-restore.zip` with your backup (Section 5c), then Fire OS 6 |
| Need TWRP | Unplug, hold **Volume Up**, plug in |
| Need fastboot | Unplug, hold **Volume Down**, plug in (rainbow ring) |
| Echo shows no light at all | `uvx firebreak@latest short` (bootrom via test point) |
| Restore the whole eMMC | `uvx firebreak@latest restore ~/echo-setup/backup-<serial>` |

Keep all three backups: firebreak's eMMC image, the `biscuit-backup/<serial>` folder, and your
ADB key.

---

## 14. References & Community

### Primary projects
| Project | Description | URL |
|---------|-------------|-----|
| **firebreak** | One-command unlock, backup, restore | https://github.com/bboe/firebreak |
| **pmaports-biscuit** | postmarketOS / Nura port for the Dot (jonasradke fork) | https://github.com/jonasradke/pmaports-biscuit |
| **pmaports-biscuit** (upstream) | The original port | https://github.com/liamtw22/pmaports-biscuit |
| **Nura** | postmarketOS, renamed Sept 2026 | https://nura.eco |
| **TECHO5-dot** | Home Assistant voice satellite firmware (32-bit) | https://github.com/HuskerMinion/techo5-dot |
| **LibreEcho** | Linux 6.1 firmware + voice assistant | https://github.com/aslater3/LibreEcho |
| **amonet** | MediaTek BROM exploit (used by firebreak) | https://github.com/R0rt1z2/amonet |

### Kernel
| Project | Description | URL |
|---------|-------------|-----|
| **bengris32/linux-mtk** | Community MT8163 kernel (base of the 7.0-rc6 port kernel) | https://github.com/bengris32/linux-mtk |

### LLM inference
| Project | Description | URL |
|---------|-------------|-----|
| **llama.cpp** | LLM inference engine (Alpine package `llama-server` etc.) | https://github.com/ggml-org/llama.cpp |
| **SmolLM2** | Small language models (135M–1.7B) | https://huggingface.co/HuggingFaceTB |
| **SymSpell** | Spelling correction + 80k frequency dictionary (MIT) | https://github.com/wolfgarbe/SymSpell |

### Community
- **XDA amonet-biscuit thread** — [Unlock / root / TWRP / unbrick, Echo Dot 2nd gen](https://xdaforums.com/t/unlock-root-twrp-unbrick-amazon-echo-dot-2nd-gen-2016-biscuit.4761416/)
- **[r/LocalLLaMA](https://reddit.com/r/LocalLLaMA)** — LLMs on constrained hardware
- **[r/homeassistant](https://reddit.com/r/homeassistant)** — Echo hacking threads for HA integration

---

## Appendix: Step-by-Step Summary

```
1.  Get the device                         ($2 Echo Dot, RS03QR)
2.  Keep it OFF WiFi                        (avoid OTA updates)
3.  Host tools + udev rules                 (adb, fastboot, uv; Section 3)
4.  Unlock                                  (uvx firebreak@latest unlock)
5.  Back up eMMC + ADB key                  (uvx firebreak@latest backup <dir>)
6.  Download + verify pmaports-biscuit zips (sha256sum -c SHA256SUMS)
7.  TWRP: amazon-biscuit-backup.zip         (check 4 firmware files; pull it; touch COPIED)
8.  TWRP: pmos-amazon-biscuit-vX.Y.zip      (~5 min, then adb reboot)
9.  Phone: join biscuit-XXXX, set up        (skip the optional apps)
10. Add SSH key, reserve the IP             (settings page :8080)
11. Trim speaker services, update           (Section 7b, biscuit-pkgjob.sh sysupdate)
12. apk add llama-server ... nodejs npm     (Sections 8, 10)
13. Fine-tune + serve the classifier        (Section 9, Q8_0, 3 threads, localhost:8090)
14. Deploy secondbrain                      (Section 10)
```

---

*Last updated: 2026-11-28*
*Device: Amazon Echo Dot 2nd Gen (RS03QR / biscuit), postmarketOS/Nura edge, pmaports-biscuit v1.6-jr*
