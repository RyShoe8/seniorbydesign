"use client";
import { useEffect, useState } from "react";
import { ask } from "./Ask";
import { api } from "./usePortalData";

type Preview = {
  id: string;
  changes: {
    name: string;
    action: string;
    company: string;
    operator: string;
  }[];
  warnings: string[];
  newOrganizations: string[];
  documents: number;
};

export default function ProjectImport({ busy, run, setMessage }: {
  busy: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  setMessage: (message: string) => void;

}) {
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState<
    {
      _id: string;
      createdAt: string;
      rolledBack?: boolean;
      changes: { name: string }[];
    }[]
  >([]);
  const [preview, setPreview] = useState<Preview | null>(null),
    [source, setSource] = useState("");
  useEffect(() => {
    let current = true;
    api("imports").then(data => { if (current) setHistory(data); })
      .catch(error => { if (current) setMessage(error.message); });
    return () => { current = false; };
  }, [revision, setMessage]);

  let importRows: {
    index: number;
    companyIndex?: number;
    name: string;
    payment: string;
    company: string;
    companyId: string;
    operator: string;
  }[] = [];
  try {
    const raw = source ? JSON.parse(source) : [];
    if (Array.isArray(raw))
      importRows = raw.map((r, index) => ({
        index,
        name: r.name || "",
        payment: r.payment || "",
        company: r.companyName || "",
        companyId: r.companyId || "",
        operator: typeof r.operator === "string" ? r.operator : "",
      }));
    else if (Array.isArray(raw.companies))
      importRows = raw.companies.flatMap(
        (
          c: {
            companyname: string;
            companyid: string;
            projects: {
              name: string;
              payment: string;
              operator: { operatorname: string };
            }[];
          },
          companyIndex: number,
        ) =>
          c.projects.map((r, index) => ({
            index,
            companyIndex,
            name: r.name || "",
            payment: r.payment || "",
            company: c.companyname || "",
            companyId: c.companyid || "",
            operator: r.operator?.operatorname || "",
          })),
      );
  } catch {}
  function correctImport(
    row: (typeof importRows)[number],
    field: string,
    value: string,
  ) {
    try {
      const raw = JSON.parse(source);
      if (Array.isArray(raw)) {
        if (field === "company" || field === "companyId") {
          for (const r of raw)
            if (r.companyId === row.companyId)
              r[field === "company" ? "companyName" : "companyId"] = value;
        } else raw[row.index][field] = value;
      } else {
        const c = raw.companies[row.companyIndex!];
        if (field === "company") c.companyname = value;
        else if (field === "companyId") c.companyid = value;
        else if (field === "operator")
          c.projects[row.index].operator.operatorname = value;
        else c.projects[row.index][field] = value;
      }
      setSource(JSON.stringify(raw, null, 2));
      setPreview(null);
    } catch {
      setMessage("The file contents are not valid. Undo the last edit and try again.");
    }
  }

  return (
    <>
        <section className="portal-panel">
          <p>
            Choose the project export file and review the changes before importing.
            Existing approvals and earlier versions are kept.
          </p>
          <label>
            Export file
            <input
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                setPreview(null);
                if (!file) return;
                if (file.size > 1_500_000) {
                  setMessage("Choose a file smaller than 1.5 MB");
                  return;
                }
                setSource(await file.text());
              }}
            />
          </label>
          <details>
            <summary>Review and correct details</summary>
            <p>
              Changes here update this upload only. They do not modify the
              original file.
            </p>
            {importRows.map((r, i) => (
              <div className="portal-panel" key={i}>
                <label>
                  Project name
                  <input
                    value={r.name}
                    onChange={(e) => correctImport(r, "name", e.target.value)}
                  />
                </label>
                <label>
                  Company name
                  <input
                    value={r.company}
                    onChange={(e) =>
                      correctImport(r, "company", e.target.value)
                    }
                  />
                </label>
                <label>
                  Company ID
                  <input
                    value={r.companyId}
                    onChange={(e) =>
                      correctImport(r, "companyId", e.target.value)
                    }
                  />
                </label>
                <label>
                  Operator name
                  <input
                    value={r.operator}
                    onChange={(e) =>
                      correctImport(r, "operator", e.target.value)
                    }
                  />
                </label>
                <label>
                  Payment
                  <select
                    value={r.payment}
                    onChange={(e) =>
                      correctImport(r, "payment", e.target.value)
                    }
                  >
                    <option value={r.payment}>{r.payment}</option>
                    {["Awaiting Confirmation", "Awaiting Payment", "Paid"]
                      .filter((v) => v !== r.payment)
                      .map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                  </select>
                </label>
              </div>
            ))}
          </details>
          <details>
            <summary>Edit the file contents</summary>
            <textarea
              aria-label="File contents"
              rows={12}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPreview(null);
              }}
            />
          </details>
          <button
            disabled={busy || !source}
            onClick={() =>
              run(async () => {
                const value = await api("imports", {
                  action: "preview",
                  data: JSON.parse(source),
                });
                setPreview(value);
              })
            }
          >
            Preview import
          </button>
          {preview && (
            <>
              <h2>Review changes</h2>
              {preview.warnings.map((w, i) => (
                <p className="portal-alert" key={i}>
                  {w}
                </p>
              ))}
              <p>
                {preview.documents} documents · New organizations:{" "}
                {preview.newOrganizations.join(", ") || "None"}
              </p>
              <div className="portal-scroll">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Company</th>
                      <th>Operator</th>
                      <th>Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.changes.map((c, i) => (
                      <tr key={i}>
                        <td>{c.name}</td>
                        <td>{c.company}</td>
                        <td>{c.operator}</td>
                        <td>{c.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Importing makes these projects available to their assigned
                organizations.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api("imports", {
                      action: "commit",
                      id: preview.id,
                    });
                    setPreview(null);
                    setRevision(value => value + 1);
                    setMessage("Import finished.");
                  })
                }
              >
                Confirm and import
              </button>
            </>
          )}
        </section>
        <section className="portal-panel">
          <h2>Import history</h2>
          {history.map((h) => (
            <div className="portal-row" key={h._id}>
              <div>
                {new Date(h.createdAt).toLocaleString()}
                <p>{h.changes.map((c) => c.name).join(", ")}</p>
              </div>
              {h.rolledBack ? (
                <span>Undone</span>
              ) : (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await ask({
                        title: "Undo this import?",
                        detail: "Project data goes back to how it was before this import, and projects it added are archived. This is not possible if any project has changed since.",
                        confirm: "Undo import",
                      })
                    )
                      run(async () => {
                        await api("imports", { action: "rollback", id: h._id });
                        setRevision(value => value + 1);
                      });
                  }}
                >
                  Undo import
                </button>
              )}
            </div>
          ))}
        </section>
    </>
  );
}
