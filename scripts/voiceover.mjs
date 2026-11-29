#!/usr/bin/env node
// Voice-over for the pitch video with the ElevenLabs text-to-speech API.
//
//   node scripts/voiceover.mjs voices                       list the account's voices
//   node scripts/voiceover.mjs generate --voice <id>         write video/voiceover/out/*.mp3
//        [--model eleven_multilingual_v2|eleven_v4] [--speed 1.0] [--only scene5-demo]
//
// The API key is read from video/.env.elevenlabs (ELEVENLABS_API_KEY=...), which Git ignores,
// or from the ELEVENLABS_API_KEY environment variable. It is never printed.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const keyFile = path.join(root, "video", ".env.elevenlabs");
const scenesFile = path.join(root, "video", "voiceover", "scenes.json");
const outDir = path.join(root, "video", "voiceover", "out");
const API = (process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io").replace(/\/$/, "");

function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  if (fs.existsSync(keyFile)) {
    const m = fs.readFileSync(keyFile, "utf8").match(/^ELEVENLABS_API_KEY=(.+)$/m);
    if (m) return m[1].trim();
  }
  fail(`No ElevenLabs key. Save it first (it is not printed):\n  printf 'ElevenLabs key: '; read -rs K; printf 'ELEVENLABS_API_KEY=%s\\n' "$K" > video/.env.elevenlabs; unset K; echo`);
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function apiError(res) {
  let detail = "";
  try {
    const j = await res.json();
    detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
  } catch {
    /* not JSON */
  }
  if (res.status === 401) return "ElevenLabs rejected the key (401). Check video/.env.elevenlabs.";
  return `ElevenLabs answered ${res.status}${detail ? `: ${detail}` : ""}`;
}

async function listVoices() {
  const key = apiKey();
  let token = null;
  const voices = [];
  do {
    const q = new URLSearchParams({ page_size: "100", ...(token ? { next_page_token: token } : {}) });
    const res = await fetch(`${API}/v2/voices?${q}`, { headers: { "xi-api-key": key } });
    if (!res.ok) fail(await apiError(res));
    const j = await res.json();
    voices.push(...(j.voices ?? []));
    token = j.has_more ? j.next_page_token : null;
  } while (token);
  if (!voices.length) return console.log("No voices on this account.");
  for (const v of voices) {
    const labels = Object.values(v.labels ?? {}).filter(Boolean).join(", ");
    console.log(`${v.voice_id}  ${v.name ?? "(unnamed)"}  [${v.category ?? "?"}]${labels ? `  ${labels}` : ""}`);
  }
}

/** Seconds of audio: ffprobe if available, else estimated from the 128 kbps bitrate. */
function seconds(file) {
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
    return Number(out.trim());
  } catch {
    return (fs.statSync(file).size * 8) / 128_000;
  }
}

async function generate() {
  const key = apiKey();
  const voice = arg("voice");
  if (!voice) fail("Pass --voice <voice id> (see: node scripts/voiceover.mjs voices).");
  const model = arg("model", "eleven_multilingual_v2");
  const speed = Number(arg("speed", "1"));
  const only = arg("only");
  const { files } = JSON.parse(fs.readFileSync(scenesFile, "utf8"));
  fs.mkdirSync(outDir, { recursive: true });

  for (const f of files.filter((x) => !only || x.id === only)) {
    // bracketed numbers are still open in the business case
    const text = f.text.replace(/\[[^\]]*\]/g, "to be filled");
    const res = await fetch(`${API}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text,
        model_id: model,
        voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed },
      }),
    });
    if (!res.ok) fail(`${f.id}: ${await apiError(res)}`);
    const file = path.join(outDir, `${f.id}.mp3`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    const s = seconds(file);
    const fit = f.target_seconds ? (s <= f.target_seconds ? `fits ${f.target_seconds} s` : `${Math.round(s - f.target_seconds)} s too long for ${f.target_seconds} s`) : "";
    console.log(`${path.relative(root, file)}  ${s.toFixed(1)} s  ${fit}`);
  }
}

const cmd = process.argv[2];
if (cmd === "voices") await listVoices();
else if (cmd === "generate") await generate();
else fail("Usage: node scripts/voiceover.mjs voices | generate --voice <id> [--model <id>] [--speed 1.0] [--only <file id>]");
