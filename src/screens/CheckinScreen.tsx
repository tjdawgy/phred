// One morning or night check-in: five-word rows, tag chips, a note, Save.
// Opening it again for the same date edits (replaces) that check-in.
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { db, type CheckinKind, type Tag } from '../db';
import { checkinDateFor, hadLateCaffeine, itemsFor, KIND_TITLE, LATE_CAFFEINE_TAG, type Item } from '../checkins/checkins';
import { addTag, getCheckin, listTags, saveCheckin } from '../checkins/store';
import { loadGoals } from '../goals';
import { caffeineOn } from '../logging/store';
import { goBack } from '../router';
import { useToast } from '../ui/Toast';
import { isoDate } from '../util/time';
import { BackBar } from './BackBar';

export function dayLabel(date: string, today = isoDate(new Date())): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const [ty, tm, td] = today.split('-').map(Number);
  const diff = Math.round((new Date(ty, tm - 1, td).getTime() - dt.getTime()) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function CheckinScreen({ kind, date: routeDate }: { kind: CheckinKind; date?: string }) {
  const [date] = useState(() => routeDate ?? checkinDateFor(kind));
  const [loaded, setLoaded] = useState(false);
  const [existing, setExisting] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [grateful, setGrateful] = useState('');
  const [tags, setTags] = useState<Tag[]>([]);
  const [suggestLate, setSuggestLate] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    (async () => {
      const [c, allTags] = await Promise.all([getCheckin(db, date, kind), listTags(db)]);
      setTags(allTags);
      if (c) {
        setExisting(true);
        setAnswers(c.answers);
        setTagIds(c.tagIds);
        setNote(c.note);
        setGrateful(c.grateful ?? '');
      }
      if (kind === 'night') {
        const [caffeine, goals] = await Promise.all([caffeineOn(db, [date]), loadGoals(db)]);
        setSuggestLate(hadLateCaffeine(date, caffeine, goals));
      }
      setLoaded(true);
    })();
  }, [date, kind]);

  const toggleTag = (id: string) => setTagIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  async function onNewTag(label: string) {
    const id = await addTag(db, label);
    if (!id) return;
    setTags(await listTags(db));
    setTagIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
  }

  async function onSave() {
    setSaving(true);
    try {
      await saveCheckin(db, { date, kind, answers, tagIds, note, grateful });
      toast(`${KIND_TITLE[kind]} saved`);
      goBack();
    } finally {
      setSaving(false);
    }
  }

  // Non-hidden tags, plus any hidden tag this check-in already uses.
  const shown = tags.filter((t) => !t.hidden || tagIds.includes(t.id));

  return (
    <main className="checkin">
      <BackBar title={KIND_TITLE[kind]} />
      <p className="muted checkin-date">
        {dayLabel(date)}
        {existing ? ' · editing' : ''}
      </p>
      {loaded && (
        <>
          <section className="card">
            {itemsFor(kind).map((item) => (
              <ScaleRow
                key={item.id}
                item={item}
                value={answers[item.id] ?? null}
                onChange={(v) => setAnswers((a) => ({ ...a, [item.id]: v }))}
              />
            ))}
            <p className="muted small-text">Tap again to clear. Skip anything.</p>
          </section>

          {kind === 'night' && (
            <>
              <h2>Grateful for…</h2>
              <section className="card">
                <textarea
                  className="text note"
                  rows={Math.min(10, Math.max(3, grateful.split('\n').length))}
                  placeholder="Optional"
                  aria-label="Grateful for"
                  value={grateful}
                  onChange={(e) => setGrateful(e.target.value)}
                />
              </section>
            </>
          )}

          <h2>Tags</h2>
          <section className="card">
            <div className="chips tag-chips">
              {shown.map((t) => {
                const on = tagIds.includes(t.id);
                const suggested = !on && suggestLate && t.id === LATE_CAFFEINE_TAG;
                return (
                  <button
                    key={t.id}
                    className={`chip${on ? ' on' : ''}${suggested ? ' suggested' : ''}`}
                    aria-pressed={on}
                    onClick={() => toggleTag(t.id)}
                  >
                    {t.label}
                    {suggested && <span className="chip-hint">Suggested</span>}
                  </button>
                );
              })}
              <NewTag onAdd={onNewTag} />
            </div>
          </section>

          <h2>Note</h2>
          <section className="card">
            <textarea
              className="text note"
              rows={3}
              placeholder="Optional"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </section>

          <button className="button primary big" onClick={onSave} disabled={saving}>
            Save
          </button>
        </>
      )}
    </main>
  );
}

/** One item: a row of five word buttons. Tapping the selected one clears it. */
function ScaleRow({ item, value, onChange }: { item: Item; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="scale-item" role="group" aria-label={item.label}>
      <div className="scale-label">{item.label}</div>
      <div className="scale">
        {item.words.map((word, i) => {
          const v = i + 1;
          return (
            <button key={word} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}>
              {word}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** "+ New tag" chip → a small field; Add (or Return) adds it and selects it. */
function NewTag({ onAdd }: { onAdd: (label: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  if (!open)
    return (
      <button
        className="chip new-tag"
        onClick={() => {
          // Focus in the same tap so the keyboard opens on iOS.
          flushSync(() => setOpen(true));
          input.current?.focus();
        }}
      >
        + New tag
      </button>
    );

  const submit = async () => {
    if (!text.trim()) return;
    await onAdd(text);
    setText('');
    setOpen(false);
  };
  return (
    <form
      className="new-tag-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        ref={input}
        className="text"
        placeholder="Tag name"
        value={text}
        onChange={(e) => setText(e.target.value)}
        enterKeyHint="done"
      />
      <button type="submit" className="button primary small" disabled={!text.trim()}>
        Add
      </button>
      <button
        type="button"
        className="button secondary small"
        onClick={() => {
          setText('');
          setOpen(false);
        }}
      >
        Cancel
      </button>
    </form>
  );
}
