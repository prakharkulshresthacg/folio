import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { db, type Attempt, type Card, type Course, type DocRecord, type Exam, type ReviewRecord, type StudySession } from "./db";
import { DAY } from "./stats";

const EMPTY: never[] = [];

export function useDocs(): DocRecord[] | undefined {
  return useLiveQuery(() => db.docs.orderBy("openedAt").reverse().toArray(), []);
}

export function useDoc(id: string | undefined): DocRecord | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.docs.get(id)) ?? null) : null), [id]);
}

export function useCards(docId?: string): Card[] {
  return useLiveQuery(() => (docId ? db.cards.where("docId").equals(docId).toArray() : db.cards.toArray()), [docId]) ?? EMPTY;
}

export function useCourses(): Course[] {
  return useLiveQuery(async () => (await db.courses.toArray()).sort((a, b) => a.createdAt - b.createdAt), []) ?? EMPTY;
}

export function useExams(): Exam[] {
  return useLiveQuery(() => db.exams.orderBy("date").toArray(), []) ?? EMPTY;
}

export function useReviews(days = 400): ReviewRecord[] {
  return useLiveQuery(() => db.reviews.where("at").above(Date.now() - days * DAY).toArray(), [days]) ?? EMPTY;
}

export function useSessions(days = 400): StudySession[] {
  return useLiveQuery(() => db.sessions.where("start").above(Date.now() - days * DAY).toArray(), [days]) ?? EMPTY;
}

export function useAttempts(): Attempt[] {
  return useLiveQuery(() => db.attempts.orderBy("at").reverse().toArray(), []) ?? EMPTY;
}

/** Re-render on an interval so due counts and clocks stay current. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    const onVis = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [ms]);
  return now;
}

export function useMedia(query: string): boolean {
  const [m, setM] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return m;
}
