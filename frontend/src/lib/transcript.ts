// Parses a pasted transcript into speaker-attributed segments.
//
// Accepted line shapes (one utterance per line; blank lines are skipped):
//   김민수: 단가를 조정할 수 있을까요?
//   [00:01:15] 김민수: 단가를 조정할 수 있을까요?
//   00:01 나: 네, 가능합니다.
// Lines without a "name:" prefix continue the previous speaker's utterance.
// Timing: a timestamp sets the start; untimed utterances start where the previous one ended.
// Duration is estimated from the text (Korean speech is roughly 6 characters per second).

export interface ParsedSegment {
  speaker_name: string;
  speaker_label: string;
  start_sec: number;
  end_sec: number;
  text: string;
}

const LINE = /^\s*(?:\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*)?([^:：\n]{1,20}?)\s*[:：]\s*(.+)$/;
const DEFAULT_SPEAKER = "참석자";

const estimateSeconds = (text: string) => Math.round(Math.max(1.5, text.length / 6) * 10) / 10;

export function parseTranscript(raw: string): ParsedSegment[] {
  const labels = new Map<string, string>();
  const segments: ParsedSegment[] = [];
  let clock = 0; // end of the last utterance; untimed lines follow on from it

  const labelFor = (who: string) => {
    if (!labels.has(who)) labels.set(who, `Speaker ${String.fromCharCode(65 + labels.size)}`);
    return labels.get(who)!;
  };

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(LINE);
    if (match) {
      const [, a, b, c, name, text] = match;
      const who = name.trim() || DEFAULT_SPEAKER;
      const start =
        a !== undefined ? (c !== undefined ? Number(a) * 3600 + Number(b) * 60 + Number(c) : Number(a) * 60 + Number(b)) : clock;
      const body = text.trim();
      const end = start + estimateSeconds(body);
      segments.push({ speaker_name: who, speaker_label: labelFor(who), start_sec: start, end_sec: end, text: body });
      clock = end;
    } else if (segments.length) {
      // Continuation of the previous utterance: extend its text and its end time.
      const last = segments[segments.length - 1];
      last.text += " " + line.trim();
      last.end_sec = last.start_sec + estimateSeconds(last.text);
      clock = last.end_sec;
    } else {
      // A leading line with no speaker: attribute it to the default speaker.
      const body = line.trim();
      segments.push({
        speaker_name: DEFAULT_SPEAKER,
        speaker_label: labelFor(DEFAULT_SPEAKER),
        start_sec: 0,
        end_sec: estimateSeconds(body),
        text: body,
      });
      clock = segments[segments.length - 1].end_sec;
    }
  }
  return segments;
}

/** Names found in a transcript, in first-appearance order (for the participants list). */
export function speakerNames(segments: ParsedSegment[]): string[] {
  return [...new Set(segments.map((s) => s.speaker_name))].filter((n) => n !== DEFAULT_SPEAKER);
}
