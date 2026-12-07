import { useLiveQuery } from "dexie-react-hooks";
import { Chat } from "../../components/Chat";
import { db } from "../../lib/db";
import { useDocs } from "../../lib/hooks";
import type { ToolProps } from "./shared";

export default function AskTab({ doc, goPage, askSeed, clearSeed }: ToolProps) {
  const docs = useDocs() ?? [];
  const bd = useLiveQuery(() => db.breakdowns.get(doc.id), [doc.id]);
  const suggestions = bd?.examQuestions?.length
    ? bd.examQuestions.slice(0, 3)
    : ["What are the main ideas of this document?", "Which terms should I be able to define?", "What would an exam ask about this?"];
  return (
    <Chat
      docId={doc.id}
      docs={docs.length ? docs : [doc]}
      seed={askSeed}
      clearSeed={clearSeed}
      onCite={(id, page) => (id === doc.id ? goPage(page) : (location.hash = `#/doc/${id}/read?page=${page}`))}
      suggestions={suggestions}
      compact
    />
  );
}
