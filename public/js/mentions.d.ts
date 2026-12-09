// Types for mentions.js, which runs in the browser and is unit-tested from server/mentions.test.ts.
export interface MentionablePerson {
  seatId: string;
  name: string;
}
export function mentionParts(text: string, people: MentionablePerson[]): Array<string | MentionablePerson>;
export function renderMentionParts(parts: Array<string | MentionablePerson>): Node[];
export function attachMentionComplete(options: { input: HTMLInputElement; people: () => MentionablePerson[] }): void;
