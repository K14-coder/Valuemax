#!/usr/bin/env node
// Voice-over for the pitch video with the ElevenLabs text-to-speech API.
//
//   node scripts/voiceover.mjs voices                       list the account's voices
//   node scripts/voiceover.mjs generate [--voice <id>]       write video/voiceover/out/*.mp3
//        (default voice and model: "voice" in video/voiceover/scenes.json)
//        [--model eleven_v4|eleven_multilingual_v2] [--speed 1.0] [--stability 0.5] [--style 0]
//        [--pause 0.6] [--only scene5-demo] [--tag alice]
//
// Each paragraph (blank-line separated) is its own request, with the paragraphs around it sent
// as context so the intonation carries over; ffmpeg joins them with a short pause.
//
// The API key is read from video/.env.elevenlabs (ELEVENLABS_API_KEY=...), which Git ignores,
// or from the ELEVENLABS_API_KEY environment variable. It is never printed.

import { execFileSync } from "node:child_process";
import os from "node:os";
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

async function speak(key, voice, model, settings, text, previous, next) {
  const res = await fetch(`${API}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: model,
      voice_settings: settings,
      ...(previous ? { previous_text: previous } : {}),
      ...(next ? { next_text: next } : {}),
    }),
  });
  if (!res.ok) throw new Error(await apiError(res));
  return Buffer.from(await res.arrayBuffer());
}

/** Join MP3 parts with `pause` seconds of silence between them (ffmpeg re-encodes to one clean file). */
function join(parts, pause, file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "voiceover-"));
  try {
    const silence = path.join(dir, "pause.mp3");
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", String(pause), "-b:a", "128k", silence]);
    const list = [];
    parts.forEach((buf, i) => {
      const f = path.join(dir, `part${i}.mp3`);
      fs.writeFileSync(f, buf);
      if (i) list.push(`file '${silence}'`);
      list.push(`file '${f}'`);
    });
    fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", file]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function generate() {
  const key = apiKey();
  const scenes = JSON.parse(fs.readFileSync(scenesFile, "utf8"));
  // the voice chosen for the video (scenes.json) unless --voice says otherwise
  const voice = arg("voice", scenes.voice?.id);
  if (!voice) fail("Pass --voice <voice id> (see: node scripts/voiceover.mjs voices).");
  const model = arg("model", scenes.voice?.model ?? "eleven_v4");
  const settings = {
    stability: Number(arg("stability", "0.5")),
    similarity_boost: 0.75,
    style: Number(arg("style", "0")),
    use_speaker_boost: true,
    speed: Number(arg("speed", "1")),
  };
  const pause = Number(arg("pause", "0.6"));
  const only = arg("only");
  const tag = arg("tag");
  const { files } = scenes;
  fs.mkdirSync(outDir, { recursive: true });

  for (const f of files.filter((x) => !only || x.id === only)) {
    // bracketed numbers are still open in the business case
    const paras = f.text
      .replace(/\[[^\]]*\]/g, "to be filled")
      .split(/\n\s*\n/)
      .map((t) => t.trim())
      .filter(Boolean);
    const parts = [];
    for (let i = 0; i < paras.length; i++) {
      try {
        parts.push(await speak(key, voice, model, settings, paras.at(i), paras.at(i - 1) && i > 0 ? paras.at(i - 1) : null, paras.at(i + 1) ?? null));
      } catch (e) {
        fail(`${f.id}, paragraph ${i + 1}: ${e.message}${model !== "eleven_multilingual_v2" ? " (try --model eleven_multilingual_v2)" : ""}`);
      }
    }
    const file = path.join(outDir, `${f.id}${tag ? `.${tag}` : ""}.mp3`);
    join(parts, pause, file);
    const s = seconds(file);
    const fit = f.target_seconds ? (s <= f.target_seconds ? `fits ${f.target_seconds} s` : `${Math.round(s - f.target_seconds)} s too long for ${f.target_seconds} s`) : "";
    console.log(`${path.relative(root, file)}  ${s.toFixed(1)} s, ${paras.length} paragraphs, ${model}  ${fit}`);
  }
}

const cmd = process.argv[2];
if (cmd === "voices") await listVoices();
else if (cmd === "generate") await generate();
else fail("Usage: node scripts/voiceover.mjs voices | generate --voice <id> [--model <id>] [--speed 1.0] [--only <file id>]");
