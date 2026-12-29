import { tr } from "./i18n";
import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ExternalLink, ChevronDown } from "lucide-react";
import { version } from "../package.json";
import "./about.css";
import notice from "../NOTICE?raw";

function DocumentText({
  label,
  load,
}: {
  label: string;
  load: () => Promise<{ default: string }>;
}) {
  const [text, setText] = useState("");
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !text)
          void load()
            .then((m) => setText(m.default))
            .catch(() => setText("Could not load document."));
      }}
    >
      <summary>
        {tr(label)}
        <ChevronDown />
      </summary>
      {text && (
        <pre tabIndex={0} lang="en">
          {text}
        </pre>
      )}
    </details>
  );
}
export function About() {
  const [error, setError] = useState("");
  const repo = "https://github.com/Leine97/Lumora";
  function link(source: boolean) {
    const url = source ? repo + "/tree/main" : repo;
    return (
      <a
        className="secondary"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          if (!isTauri()) return;
          e.preventDefault();
          setError("");
          invoke("open_project", { source }).catch(() => setError(url));
        }}
      >
        {source ? tr("Source code") : "GitHub"}
        <ExternalLink />
      </a>
    );
  }
  return (
    <div className="about">
      <h1>{tr("About Lumora")}</h1>
      <section>
        <div className="about-heading">
          <img src="/lumora.svg" width="72" height="72" alt="" />
          <div>
            <h2>
              Lumora <small>v{version}</small>
            </h2>
            <p>{tr("Original development by Leine97")}</p>
          </div>
        </div>
        <div className="about-links">
          {link(false)}
          {link(true)}
        </div>
        {error && (
          <p role="alert">
            {tr("Open this link in your browser ·")} {tr(error)}
          </p>
        )}
        <p>© 2026 Leine97 · GPL-3.0-only</p>
        <p>
          {tr(
            "You may redistribute and modify Lumora under GNU GPL version 3. It comes without warranty.",
          )}
        </p>
        <details>
          <summary>
            {tr("Copyright and attribution")}
            <ChevronDown />
          </summary>
          <pre tabIndex={0} lang="en">
            {notice}
          </pre>
        </details>
        <DocumentText
          label="GNU General Public License v3.0"
          load={() => import("../LICENSE?raw")}
        />
        <DocumentText
          label={tr("Third-party notices")}
          load={() => import("../THIRD-PARTY-NOTICES.txt?raw")}
        />
      </section>
    </div>
  );
}
