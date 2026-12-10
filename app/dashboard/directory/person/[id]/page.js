"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { auth, db } from "../../../../../lib/firebase";
import { withoutTrashed } from "../../../../../lib/trash";
import { historyForPerson, countsByKind } from "../../../../../lib/personHistory";
import { personName } from "../../../../../lib/people";
import { addressKey } from "../../../../../lib/addresses";
import { sortRows } from "../../../../../lib/sorting";
import SortableHeader from "../../../../components/SortableHeader";
import { withDollar } from "../../../../../lib/analytics";
import DashboardHeader from "../../../../components/DashboardHeader";
import MobileNav from "../../../../components/MobileNav";
import ConfirmDialog from "../../../../components/ConfirmDialog";
import PageLoading from "../../../../components/PageLoading";
import BackButton from "../../../../components/BackButton";

const SESSION_LENGTH_MS = 10 * 60 * 60 * 1000;
const clearSession = () => localStorage.removeItem("loginTimestamp");

const valuesOf = (record, plural, single) => {
  const list = Array.isArray(record?.[plural]) ? record[plural].filter(Boolean) : [];
  if (list.length) return list;
  return record?.[single] ? [record[single]] : [];
};

// One person at one firm: how to reach them, what's been written about
// them, and every project, pipeline entry and parts order they've been
// named on.
function PersonPageContent() {
  const params = useParams();
  const router = useRouter();
  const contactId = params.id;

  const [uid, setUid] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [person, setPerson] = useState(null);
  const [company, setCompany] = useState(null);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [pipeline, setPipeline] = useState([]);
  const [parts, setParts] = useState([]);
  const [myReminders, setMyReminders] = useState([]);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [personNotes, setPersonNotes] = useState([]);
  const [confirmingNote, setConfirmingNote] = useState(null);
  const [historySort, setHistorySort] = useState({ key: "date", direction: "desc" });

  useEffect(() => {
    let timer;
    const unsub = onAuthStateChanged(auth, async (user) => {
      const loginTimestamp = Number(localStorage.getItem("loginTimestamp") || 0);
      const elapsed = Date.now() - loginTimestamp;
      if (!user || !loginTimestamp || elapsed > SESSION_LENGTH_MS) {
        clearSession();
        signOut(auth);
        router.push("/");
        return;
      }
      timer = setTimeout(() => {
        clearSession();
        signOut(auth);
        router.push("/");
      }, SESSION_LENGTH_MS - elapsed);
      setUid(user.uid);

      try {
        const profileSnap = await getDoc(doc(db, "users", user.uid));
        if (!profileSnap.exists() || profileSnap.data().disabled) {
          clearSession();
          await signOut(auth);
          router.push("/");
          return;
        }
        setMyProfile(profileSnap.data());

        const personSnap = await getDoc(doc(db, "contacts", contactId));
        if (!personSnap.exists()) {
          setNotFound(true);
          setLoaded(true);
          return;
        }
        const record = { id: personSnap.id, ...personSnap.data() };
        setPerson(record);

        const notesSnap = await getDocs(collection(db, "contacts", contactId, "notes"));
        setPersonNotes(
          notesSnap.docs.map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")))
        );

        const [companySnap, projectsSnap, pipelineSnap, partsSnap, usersSnap, remindersSnap] = await Promise.all([
          record.companyId ? getDoc(doc(db, "companies", record.companyId)) : Promise.resolve(null),
          getDocs(collection(db, "customers")),
          getDocs(collection(db, "pipeline")),
          getDocs(collection(db, "parts")),
          getDocs(collection(db, "users")),
          getDocs(query(collection(db, "reminders"), where("userId", "==", user.uid)))
        ]);
        if (companySnap?.exists()) setCompany({ id: companySnap.id, ...companySnap.data() });
        setProjects(withoutTrashed(projectsSnap.docs.map(d => ({ id: d.id, ...d.data() }))));
        setPipeline(withoutTrashed(pipelineSnap.docs.map(d => ({ id: d.id, ...d.data() }))));
        setParts(withoutTrashed(partsSnap.docs.map(d => ({ id: d.id, ...d.data() }))));
        setUsers(usersSnap.docs.map(d => ({ id: d.id, ...d.data() })));
        // Reminders are private -- this is only ever the signed-in viewer's
        // own, never a teammate's. A reminder tagged with this person
        // belongs in their history the same as any project or pipeline
        // entry would.
        setMyReminders(remindersSnap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoaded(true);
      } catch (err) {
        setLoadError(err.message || "Something went wrong loading this person.");
        setLoaded(true);
      }
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  const firmName = company?.name || person?.companyName || "";

  const history = useMemo(
    () => (person ? historyForPerson({ person: person.name, firmName, projects, pipeline, parts, reminders: myReminders }) : []),
    [person, firmName, projects, pipeline, parts, myReminders]
  );
  const counts = countsByKind(history);
  const historyColumns = {
    name: { kind: "text", get: r => r.name },
    kind: { kind: "text", get: r => r.kind },
    role: { kind: "text", get: r => r.role },
    address: { kind: "text", get: r => r.address },
    status: { kind: "text", get: r => r.status },
    value: { kind: "money", get: r => r.value },
    date: { kind: "date", get: r => r.date }
  };

  const nameOf = (id) => (id ? personName(users.find(u => u.id === id)) : "someone");

  const addNote = async () => {
    const text = noteDraft.trim();
    if (!text) return;
    setSavingNote(true);
    try {
      const entry = { text, by: uid, byName: nameOf(uid), at: new Date().toISOString() };
      const ref = await addDoc(collection(db, "contacts", contactId, "notes"), entry);
      setPersonNotes(prev => [...prev, { id: ref.id, ...entry }]);
      // Kept on the contact too, so the Directory list still shows the
      // latest note at a glance.
      await updateDoc(doc(db, "contacts", contactId), { notes: text }).catch(() => {});
      setNoteDraft("");
    } catch (err) {
      setLoadError(`Couldn't save that note: ${err.message}`);
    } finally {
      setSavingNote(false);
    }
  };

  // Your own notes only -- the rule checks the author, so this is not the
  // only thing standing between someone and a teammate's note.
  const deleteNote = async () => {
    setSavingNote(true);
    try {
      if (confirmingNote.legacyIndex !== undefined) {
        const history = (person.notesHistory || []).filter((_, i) => i !== confirmingNote.legacyIndex);
        await updateDoc(doc(db, "contacts", contactId), { notesHistory: history });
        setPerson(prev => ({ ...prev, notesHistory: history }));
      } else {
        await deleteDoc(doc(db, "contacts", contactId, "notes", confirmingNote.id));
        setPersonNotes(prev => prev.filter(n => n.id !== confirmingNote.id));
      }
      setConfirmingNote(null);
    } catch (err) {
      setLoadError(`Couldn't delete that note: ${err.message}`);
    } finally {
      setSavingNote(false);
    }
  };

  if (loadError && !person) {
    return (
      <div className="dashboard-page">
        <div className="admin-card" style={{ maxWidth: 480 }}>
          <h3 className="modal-title">Couldn&apos;t load this person</h3>
          <p className="modal-subtitle">{loadError}</p>
          <BackButton fallback="/dashboard/directory" fallbackLabel="Directory" />
        </div>
      </div>
    );
  }
  if (notFound) {
    return (
      <div className="dashboard-page">
        <div className="admin-card" style={{ maxWidth: 480 }}>
          <h3 className="modal-title">Person not found</h3>
          <p className="modal-subtitle">They may have been deleted or merged into someone else.</p>
          <BackButton fallback="/dashboard/directory" fallbackLabel="Directory" />
        </div>
      </div>
    );
  }
  if (!loaded || !person) return <PageLoading />;

  const emails = valuesOf(person, "emails", "email");
  const phones = valuesOf(person, "phones", "phone");
  const notes = [...personNotes].reverse();
  // Anything written into the contact before notes became documents.
  const legacyNotes = [
    ...(person.notesHistory || []),
    ...(person.notes && !(person.notesHistory || []).some(h => h.text === person.notes) && !personNotes.some(n => n.text === person.notes)
      ? [{ text: person.notes }]
      : [])
  ];

  return (
    <div className="dashboard-page">
      <div className="dashboard-header">
        <div className="dashboard-brand">
          <MobileNav uid={uid} profile={myProfile} />
          <img src="/logo.svg" alt="Bullock Logan" className="dashboard-logo" />
          <h1 className="dashboard-title">{person.name}</h1>
        </div>
        <div className="dashboard-header-actions">
          <BackButton
            fallback={company ? `/dashboard/directory/company/${company.id}` : "/dashboard/directory"}
            fallbackLabel={company ? company.name : "Directory"}
            arrow
          />
          <DashboardHeader uid={uid} />
        </div>
      </div>

      <div className="project-page">
        <div className="project-section">
          <h4 className="field-label">Details</h4>
          <p><strong>Firm:</strong> {firmName || "—"}</p>
          <p><strong>Title:</strong> {person.title || "—"}</p>
          <p><strong>Email:</strong> {emails.length ? emails.join(", ") : "—"}</p>
          <p><strong>Phone:</strong> {phones.join(", ") || "—"}</p>
          <p className="private-note-hint">
            {history.length
              ? `${history.length} ${history.length === 1 ? "job" : "jobs"} on file — ${counts.Project || 0} project${(counts.Project || 0) === 1 ? "" : "s"}, ${counts.Pipeline || 0} pipeline, ${counts.Parts || 0} parts.`
              : "Nothing on file with them yet."}
          </p>
        </div>

        <div className="project-section">
          <h4 className="field-label">Notes about {person.name.split(" ")[0]}</h4>
          <textarea
            className="field"
            style={{ width: "100%", height: 70 }}
            placeholder="What's worth remembering about working with them?"
            value={noteDraft}
            onChange={e => setNoteDraft(e.target.value)}
          />
          <button className="btn btn-primary" disabled={savingNote || !noteDraft.trim()} onClick={addNote}>
            {savingNote ? "Saving…" : "Add note"}
          </button>

          {notes.length === 0 && legacyNotes.length === 0 && (
            <p className="private-note-hint" style={{ marginTop: 10 }}>No notes yet.</p>
          )}
          {/* Notes from before they moved into their own documents. */}
          {legacyNotes.map((n, i) => (
            <div key={`legacy-${i}`} className="notes-history-item notes-history-row" style={{ marginTop: 10 }}>
              <div>
                <div style={{ whiteSpace: "pre-wrap" }}>{n.text}</div>
                <div className="notes-history-date">
                  {n.byName || nameOf(n.by) || "earlier note"}{n.at ? ` · ${String(n.at).slice(0, 10)}` : ""}
                </div>
              </div>
              {n.by === uid && (
                <button className="btn btn-secondary" onClick={() => setConfirmingNote({ ...n, legacyIndex: i })}>Delete</button>
              )}
            </div>
          ))}
          {notes.map((n, i) => (
            <div key={n.id || `${n.at}-${i}`} className="notes-history-item notes-history-row" style={{ marginTop: 10 }}>
              <div>
                <div style={{ whiteSpace: "pre-wrap" }}>{n.text}</div>
                <div className="notes-history-date">
                  {n.byName || nameOf(n.by)} · {String(n.at || "").slice(0, 10)}
                </div>
              </div>
              {n.by === uid && (
                <button className="btn btn-secondary" onClick={() => setConfirmingNote(n)}>Delete</button>
              )}
            </div>
          ))}
        </div>

        {confirmingNote && (
          <ConfirmDialog
            title="Delete this note?"
            confirmLabel="Delete"
            danger
            busy={savingNote}
            onConfirm={deleteNote}
            onCancel={() => setConfirmingNote(null)}
          >
            <p className="modal-subtitle">It&apos;s gone for good — no copy is kept.</p>
          </ConfirmDialog>
        )}

        <div className="project-section detail-span-full">
          <h4 className="field-label">Work with {person.name}</h4>
          {history.length === 0 ? (
            <p className="private-note-hint">
              Nothing yet. Projects, pipeline entries and parts orders naming them at {firmName || "this firm"} show up here.
            </p>
          ) : (
            <div className="analytics-table-wrap">
            <table className="analytics-table stack-on-phone">
              <thead>
                <tr>
                  <SortableHeader label="What" columnKey="name" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Type" columnKey="kind" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Their role" columnKey="role" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Address" columnKey="address" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Status" columnKey="status" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Value" columnKey="value" kind="money" sort={historySort} onSort={setHistorySort} />
                  <SortableHeader label="Date" columnKey="date" kind="date" sort={historySort} onSort={setHistorySort} />
                </tr>
              </thead>
              <tbody>
                {sortRows(history, historyColumns, historySort).map(row => (
                  <tr key={`${row.kind}-${row.id}`} style={{ cursor: "pointer" }} onClick={() => router.push(row.href)}>
                    <td data-label="What">{row.name}</td>
                    <td data-label="Type">{row.kind}</td>
                    <td data-label="Their role">{row.role}</td>
                    <td data-label="Address">
                      {row.address
                        ? <button type="button" className="link-muted matching-select-link" onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/directory/address/${addressKey(row.address)}`); }}>{row.address}</button>
                        : "—"}
                    </td>
                    <td data-label="Status">{row.status || "—"}</td>
                    <td data-label="Value">{withDollar(row.value) || "—"}</td>
                    <td data-label="Date">{row.date || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PersonPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PersonPageContent />
    </Suspense>
  );
}
