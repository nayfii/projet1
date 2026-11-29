/**
 * Cendr Meeting: the audio of an imported video (or of an audio file too long to transcribe at once),
 * extracted and cut by FFmpeg in the render worker's container (docs/MEETINGS.md "Import", worker/), the
 * project's one place with FFmpeg — never in our serverless functions. Pure: the worker and the tests
 * build the same command. Arguments are a list, never a shell string.
 */

/** Each part lasts this long: short enough for the transcription model (it writes ~2,000 tokens at most). */
export const MEDIA_PART_SECONDS = 300;
/** A cut part is speech in Opus at 32 kbit/s: ≈ 1.2 MB for 5 minutes, far under the model's 25 MB. */
export const MEDIA_PART_MAX_BYTES = 25 * 1024 * 1024;
/** Four hours of meeting at most (as in SQL). */
export const MEDIA_MAX_PARTS = Math.ceil((4 * 3600) / MEDIA_PART_SECONDS) + 1;

/** The files FFmpeg writes, in order: part-0000.ogg, part-0001.ogg… */
export const MEDIA_PART_PATTERN = "part-%04d.ogg";
export const MEDIA_PART_FILE = /^part-(\d{4})\.ogg$/;

/**
 * The first audio track only (no video, no subtitles, no metadata), mono, 16 kHz, Opus 32 kbit/s, cut
 * every `MEDIA_PART_SECONDS` into Ogg files whose times start at zero.
 */
export function extractAudioArgs(input: string, outputDir: string, partSeconds: number = MEDIA_PART_SECONDS): string[] {
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-i",
    input,
    "-map",
    "0:a:0",
    "-vn",
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-f",
    "segment",
    "-segment_time",
    String(partSeconds),
    "-segment_format",
    "ogg",
    "-reset_timestamps",
    "1",
    `${outputDir}/${MEDIA_PART_PATTERN}`,
  ];
}

/** FFprobe: a file's duration in seconds (`format=duration`, plain text). */
export function probeDurationArgs(file: string): string[] {
  return ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file];
}

/** The parts FFmpeg wrote, in order (only the names it writes; anything else in the folder is ignored). */
export function partFiles(names: string[]): { seq: number; name: string }[] {
  return names
    .flatMap((name) => {
      const m = MEDIA_PART_FILE.exec(name);
      return m ? [{ seq: Number(m[1]), name }] : [];
    })
    .sort((a, b) => a.seq - b.seq);
}
