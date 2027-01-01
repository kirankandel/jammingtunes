// How much each guest did today and the last day they were here, so banter can tell when someone has
// gone quiet or come alive. That may be yesterday, before a weekend, or at a party months ago, so it
// goes by time since they arrived, not the clock. Only counts are kept, never what anyone wrote or played.
// Seats don't last overnight, so people are matched by name.

// A party past midnight is still the same day.
const DAY_STARTS_AT_HOUR = 5;
// Days the room was open, however far apart.
const KEPT_DAYS = 5;
const BUSY = 20;
const SILENT = 2;
// Gone quiet: less than this share of what they'd done after as long here.
const QUIET_SHARE = 0.25;

interface PersonDay {
  // Minutes into the day when they were first seen.
  since: number;
  // How much they did in each hour after that, up to the last one they were seen in.
  hours: number[];
  teased?: boolean;
}

export interface ActivityDay {
  // Year, month and date, such as "2027-01-01".
  day: string;
  people: Record<string, PersonDay>;
}

export interface ChangeOfPace {
  kind: "wentQuiet" | "cameAlive";
  isYesterday: boolean;
}

export class Activity {
  // Oldest first.
  #days: ActivityDay[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** They're in the room, whether or not they're doing anything. */
  seen(name: string): void {
    this.#count(name, 0);
  }

  did(name: string): void {
    this.#count(name, 1);
  }

  /** How today compares with the last day they were here, or null when it's much the same. */
  changeOfPace(name: string): ChangeOfPace | null {
    const { day, minute } = this.#clock();
    const today = this.#days.find((entry) => entry.day === day)?.people[keyOf(name)];
    const lastDay = this.#days.findLast((entry) => entry.day < day && keyOf(name) in entry.people);
    const before = lastDay?.people[keyOf(name)];
    if (!today || !before || today.teased) return null;
    const isYesterday = lastDay!.day === this.#clock(-1).day;
    const done = total(today.hours);
    // This hour isn't over, so it counts for whichever day makes the change look smaller. In someone's
    // first hour that leaves nothing to compare with, so nobody is called quiet for only just arriving.
    const hour = Math.floor((minute - today.since) / 60);
    const doneBefore = total(before.hours.slice(0, hour));
    if (doneBefore >= BUSY && done < doneBefore * QUIET_SHARE) return { kind: "wentQuiet", isYesterday };
    // Looking in for a few minutes isn't being silent.
    const stayedAWhile = before.hours.length > 1;
    const wasSilent = stayedAWhile && total(before.hours.slice(0, hour + 1)) <= SILENT;
    return wasSilent && done >= BUSY ? { kind: "cameAlive", isYesterday } : null;
  }

  /** Once a day is enough. */
  teased(name: string): void {
    this.#personToday(name).teased = true;
  }

  toSnapshot(): ActivityDay[] {
    return structuredClone(this.#days);
  }

  restore(days: ActivityDay[] | undefined): void {
    this.#days = structuredClone(days ?? []);
  }

  #count(name: string, times: number): void {
    const { since, hours } = this.#personToday(name);
    const hour = Math.floor((this.#clock().minute - since) / 60);
    while (hours.length <= hour) hours.push(0);
    hours[hour]! += times;
  }

  #personToday(name: string): PersonDay {
    const { day, minute } = this.#clock();
    let today = this.#days.find((entry) => entry.day === day);
    if (!today) {
      today = { day, people: {} };
      this.#days = [...this.#days, today].slice(-KEPT_DAYS);
    }
    return (today.people[keyOf(name)] ??= { since: minute, hours: [] });
  }

  /** The day it is, counted from 5 in the morning, and how many minutes of it have passed. */
  #clock(daysFromNow = 0): { day: string; minute: number } {
    const date = new Date(this.#now());
    date.setHours(date.getHours() - DAY_STARTS_AT_HOUR);
    date.setDate(date.getDate() + daysFromNow);
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
    return { day, minute: date.getHours() * 60 + date.getMinutes() };
  }
}

// A prefix, so a name like "constructor" can't be mistaken for something every object has.
function keyOf(name: string): string {
  return `@${name.trim().toLowerCase()}`;
}

function total(counts: number[]): number {
  return counts.reduce((sum, count) => sum + count, 0);
}
