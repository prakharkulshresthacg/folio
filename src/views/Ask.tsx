import { useEffect, useState } from "react";
import { Chat } from "../components/Chat";
import { Working } from "../components/ui";
import { useCourses, useDocs } from "../lib/hooks";
import { href, useRoute } from "../lib/router";

export default function Ask() {
  const docs = useDocs();
  const courses = useCourses();
  const route = useRoute();
  const [seed, setSeed] = useState<string | undefined>(route.query.get("q") ?? undefined);
  const [course, setCourse] = useState("all");

  useEffect(() => {
    const q = route.query.get("q");
    if (q) setSeed(q);
  }, [route.query]);

  if (!docs) return <Working label="Opening" />;
  const ready = docs.filter((d) => d.status === "ready" && (course === "all" || d.courseId === course));

  return (
    <div className="ask-view">
      <div className="view-head">
        <div>
          <h1 className="title">Ask</h1>
          <p>One question across your whole library. Every answer names the document and page it comes from.</p>
        </div>
        {courses.length > 0 && (
          <div className="seg" role="group" aria-label="Search in">
            <button aria-pressed={course === "all"} onClick={() => setCourse("all")}>
              All material
            </button>
            {courses.map((c) => (
              <button key={c.id} aria-pressed={course === c.id} onClick={() => setCourse(c.id)}>
                {c.code || c.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {docs.length ? (
        <Chat
          key={course}
          docs={ready}
          seed={seed}
          clearSeed={() => setSeed(undefined)}
          suggestions={["Summarise what I have studied so far", "Which topics come up across several documents?", "Quiz me on the hardest idea in my material"]}
        />
      ) : (
        <div className="empty">
          <p>Add material to your library first. Then ask questions across all of it at once.</p>
          <a className="btn primary" href={href("library", "add")}>
            Add material
          </a>
        </div>
      )}
    </div>
  );
}
