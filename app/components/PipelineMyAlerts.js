"use client";

import { useEffect, useState } from "react";
import { addDoc, collection, deleteDoc, doc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { localDateKey } from "../../lib/closedProjects";
import { remindableTeam, describeTeam } from "../../lib/pipelinePeople";
import { personName } from "../../lib/people";
import { completedPayload, openOnly, doneOnly, describeDone } from "../../lib/reminders";
import ConfirmDialog from "./ConfirmDialog";
import Icon from "./Icon";

// A signed-in user's own alert dates for one pipeline entry. They're stored
// as that user's private reminders (with pipelineId set), so they show up on
// that person's calendar, My Projects, and digest -- and nobody else's.
export default function PipelineMyAlerts({ pipeline, uid, users = [] }) {
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [remindAll, setRemindAll] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ask, setAsk] = useState(null);

  // Everyone on the entry, minus me -- I get the reminder either way.
  const team = remindableTeam(pipeline, users).filter(u => u.id !== uid);

  // Whoever is signed in is always in the list once it has loaded, so an
  // empty one means it hasn't arrived yet -- not that the entry is a
  // one-man job. Saying "nobody else is on this entry" in that moment is
  // a claim this box can't make yet.
  const teamKnown = (users || []).length > 0;

  const load = async () => {
    try {
      const snap = await getDocs(query(collection(db, "reminders"), where("userId", "==", uid)));
      setAlerts(
        snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(r => r.pipelineId === pipeline.id)
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
      );
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Couldn't load your alerts.");
    }
  };

  useEffect(() => {
    if (uid && pipeline?.id) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, pipeline?.id]);

  const add = async () => {
    if (!date) return setError("Pick a date for the reminder.");
    setSaving(true);
    setError("");
    setNotice("");
    try {
      // Reminders are private per person, so "remind everyone" writes one
      // each: mine, plus one for everybody working the entry.
      const recipients = remindAll ? [uid, ...team.map(u => u.id)] : [uid];
      const stamp = new Date().toISOString();
      await Promise.all(recipients.map(userId => addDoc(collection(db, "reminders"), {
        userId,
        pipelineId: pipeline.id,
        subject: `Pipeline: ${pipeline.title}`,
        date, // saved on the day they picked, weekend included
        notes: note.trim() || null,
        // Says where a reminder someone didn't set came from.
        setBy: userId === uid ? null : uid,
        createdAt: stamp
      })));
      setDate("");
      setNote("");
      if (remindAll && team.length) {
        setNotice(`Alert added for you and ${describeTeam(team, personName)}.`);
      }
      await load();
    } catch (err) {
      setError(`Couldn't add the alert: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id) => {
    try {
      await deleteDoc(doc(db, "reminders", id));
      setAlerts(prev => prev.filter(a => a.id !== id));
    } catch (err) {
      setError(`Couldn't remove the alert: ${err.message}`);
    }
  };

  const complete = (r) => setAsk({
    subject: r.subject || r.date,
    onConfirm: () => reallyComplete(r)
  });

  const reallyComplete = async (r) => {
    setAsk(null);
    setError("");
    try {
      await updateDoc(doc(db, "reminders", r.id), completedPayload(uid));
      setAlerts(prev => prev.map(x => (x.id === r.id ? { ...x, ...completedPayload(uid) } : x)));
    } catch (err) {
      setError(`Couldn't complete the reminder: ${err.message}`);
    }
  };

  const today = localDateKey(new Date());

  return (
    <div className="project-section">
      <h4 className="field-label">My Reminders</h4>
      <p className="private-note-hint" style={{ marginBottom: 10 }}>
        Add your own reminder dates for this entry, before or after the bid date{pipeline.bidDate ? ` (${pipeline.bidDate})` : ""}.
        These are yours -- they show on your calendar, My Projects and digest emails, and nobody else sees them unless you tick &quot;Remind everyone on this entry&quot; below. Reminders you attach to this entry from + Add Reminder show here too.
      </p>

      {loadError && <p className="settings-status is-error">⚠ Couldn't load your reminders: {loadError}</p>}
      {!loadError && alerts.length === 0 && <p className="private-note-hint">You haven't added any reminders for this entry.</p>}

      {openOnly(alerts).map(a => (
        <div key={a.id} className="notes-history-item notes-history-row">
          <div>
            <div>
              <strong>{a.date}</strong>
              {a.date < today && <span className="role-badge" style={{ marginLeft: 8 }}>Past</span>}
            </div>
            {a.subject && a.subject !== `Pipeline: ${pipeline.title}` && <div>{a.subject}</div>}
            {a.notes && <div className="notes-history-date" style={{ whiteSpace: "pre-wrap" }}>{a.notes}</div>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" onClick={() => complete(a)}>Complete</button>
            <button className="btn btn-secondary" onClick={() => remove(a.id)}>Remove</button>
          </div>
        </div>
      ))}

      {/* Finished ones read as a log of what was chased and when, instead
          of Remove being the only way to clear one -- which used to erase
          it for good. Still private: these are your own reminders. */}
      {doneOnly(alerts).length > 0 && (
        <>
          <h4 className="field-label" style={{ marginTop: 14 }}>Done ({doneOnly(alerts).length})</h4>
          {doneOnly(alerts).map(a => (
            <div key={a.id} className="notes-history-item is-done">
              <div><Icon name="check" size={12} className="mark mark-won" /> {a.subject && a.subject !== `Pipeline: ${pipeline.title}` ? a.subject : a.date}</div>
              <div className="notes-history-date">{describeDone(a)}</div>
              {a.notes && <div className="notes-history-date" style={{ whiteSpace: "pre-wrap" }}>{a.notes}</div>}
            </div>
          ))}
        </>
      )}

      <div className="my-alert-add">
        <div>
          <label className="field-label" htmlFor={`my-alert-date-${pipeline.id}`}>Reminder date</label>
          <input id={`my-alert-date-${pipeline.id}`} className="field" type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor={`my-alert-note-${pipeline.id}`}>Note (optional)</label>
          <input
            id={`my-alert-note-${pipeline.id}`}
            className="field"
            autoComplete="off"
            placeholder="e.g. Call the engineer for addenda"
            value={note}
            onChange={e => setNote(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") add(); }}
          />
        </div>
        <button className="btn btn-primary" disabled={saving} onClick={add}>{saving ? "Adding…" : "Add Reminder"}</button>
      </div>

      {/* Always here, so it's findable even on an entry that currently has
          nobody else on it. */}
      <label className="settings-check" htmlFor={`my-alert-all-${pipeline.id}`} style={{ marginTop: 8 }}>
        <input
          id={`my-alert-all-${pipeline.id}`}
          type="checkbox"
          disabled={!teamKnown || team.length === 0}
          checked={remindAll && teamKnown && team.length > 0}
          onChange={e => setRemindAll(e.target.checked)}
        />
        <span>
          Remind everyone on this entry
          <span className="private-note-hint" style={{ margin: "0 0 0 6px" }}>
            {!teamKnown
              ? "checking who else is on this entry…"
              : team.length
                ? `${describeTeam(team, personName)} — everyone this entry is assigned to or shared with, plus the reps on the bidding firms`
                : "nobody else is on this entry yet"}
          </span>
        </span>
      </label>

      {notice && <p className="private-note-hint">{notice}</p>}
      {error && <p className="settings-status is-error">{error}</p>}

      {ask && (
        <ConfirmDialog
          title="Mark this reminder complete?"
          confirmLabel="Mark complete"
          onCancel={() => setAsk(null)}
          onConfirm={ask.onConfirm}
        >
          <p>&quot;{ask.subject}&quot; moves to Done. It stays on this entry and on your calendar on the day it was due.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
