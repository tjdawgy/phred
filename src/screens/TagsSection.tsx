// Settings → "Check-in tags": rename or hide. No delete, so history keeps its labels.
import { useEffect, useState } from 'react';
import { db, type Tag } from '../db';
import { listTags, renameTag, setTagHidden, useCheckinsVersion } from '../checkins/store';

export function TagsSection() {
  const v = useCheckinsVersion();
  const [tags, setTags] = useState<Tag[] | null>(null);
  useEffect(() => {
    listTags(db).then(setTags);
  }, [v]);

  return (
    <>
      <h2>Check-in tags</h2>
      <section className="card">
        <p className="muted small-text">Hidden tags stay on past check-ins but aren't offered for new ones.</p>
        <ul className="entries">{tags?.map((t) => <TagRow key={t.id} tag={t} />)}</ul>
      </section>
    </>
  );
}

function TagRow({ tag }: { tag: Tag }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(tag.label);
  const [error, setError] = useState<string | null>(null);

  if (editing)
    return (
      <li className="entry-edit">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const err = await renameTag(db, tag.id, text);
            setError(err);
            if (!err) setEditing(false);
          }}
        >
          <input className="text" value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="done" />
          {error && <p className="error small-text">{error}</p>}
          <div className="button-row">
            <button type="submit" className="button primary small" disabled={!text.trim()}>
              Save
            </button>
            <button
              type="button"
              className="button secondary small"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      </li>
    );

  return (
    <li className="tag-row">
      <span className={`entry-name${tag.hidden ? ' muted' : ''}`}>
        {tag.label}
        {tag.hidden && <span className="tag hidden-tag">Hidden</span>}
      </span>
      <button
        className="text-link"
        onClick={() => {
          setText(tag.label);
          setEditing(true);
        }}
      >
        Rename
      </button>
      <button className="text-link" onClick={() => setTagHidden(db, tag.id, !tag.hidden)}>
        {tag.hidden ? 'Show' : 'Hide'}
      </button>
    </li>
  );
}
