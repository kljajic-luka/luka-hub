/**
 * One recorder at a time (ADR 0079 decision 4). The message bar and a question's microphone are
 * separate buttons over the same microphone and the same recorder: whoever starts first holds it
 * until its words are in, and the other says where the recording is instead of taking it over.
 */
interface Holder {
  id: string;
  /** Where the recording is, for the other button's message: "the message bar", "a question". */
  place: string;
}

let holder: Holder | null = null;

/** Takes the recorder for `id`. False, with nothing changed, while someone else holds it. */
export function claimVoice(id: string, place: string): boolean {
  if (holder && holder.id !== id) return false;
  holder = { id, place };
  return true;
}

/** Gives the recorder back; a no-op for anyone but its holder. */
export function releaseVoice(id: string): void {
  if (holder?.id === id) holder = null;
}

/** Who holds the recorder, if anyone. */
export function voiceHolder(): Holder | null {
  return holder;
}

/** What a button says when the other one is recording. */
export function voiceBusyMessage(): string {
  return `Already recording in ${holder?.place ?? "another place"}. Stop it there first.`;
}
