'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, LoaderCircle, Search, ShieldCheck } from 'lucide-react';
import { getLibraryCandidates, getSkills, type CandidateReport, type SkillManifest } from './api';
import { LabSelect } from './ui/Select';

export function LibraryCandidates() {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [report, setReport] = useState<CandidateReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function search(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setReport(null);
    try {
      setReport(await getLibraryCandidates(query.trim(), kind));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'The candidate source could not be searched.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="library-candidates">
      <summary>
        <BookOpen size={16} />
        <span>Inspect library candidates</span>
      </summary>
      <p>
        Search a reviewed local ChilaBoard source for symbols and footprints. Candidates remain
        separate from the controlled component selection above.
      </p>
      <form onSubmit={search}>
        <label className="field">
          <span>Part or package</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Part number or package"
            maxLength={120}
            required
            disabled={busy}
          />
        </label>
        <LabSelect
          label="Library type"
          value={kind}
          onValueChange={setKind}
          disabled={busy}
          options={[
            { value: '', label: 'Symbols and footprints' },
            { value: 'symbol', label: 'Symbols' },
            { value: 'footprint', label: 'Footprints' },
          ]}
        />
        <button className="button" disabled={busy || !query.trim()}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}Search library
        </button>
      </form>
      {error && (
        <p className="candidate-error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <div className="candidate-results" role="status">
          <div className="candidate-source">
            <strong>{report.match_count} candidates</strong>
            <span>{report.source.filename}</span>
            <code title={report.source.sha256}>SHA-256 {report.source.sha256.slice(0, 16)}</code>
          </div>
          {report.results.map((part) => (
            <article key={part.kind + ':' + part.source_line}>
              <header>
                <strong>{part.name}</strong>
                <span>
                  {part.kind} · line {part.source_line}
                </span>
              </header>
              <p>{part.description || 'No source description'}</p>
              <dl>
                <div>
                  <dt>MPN</dt>
                  <dd>{part.manufacturer_part_number || 'Unspecified'}</dd>
                </div>
                <div>
                  <dt>Package</dt>
                  <dd>{part.package || 'Unspecified'}</dd>
                </div>
                <div>
                  <dt>Library</dt>
                  <dd>{part.library_path}</dd>
                </div>
              </dl>
            </article>
          ))}
          {report.results.length === 0 && <p>No matching entries exist in this source.</p>}
          <p className="candidate-boundary">
            <ShieldCheck size={14} />
            Inspection only · controlled library unchanged
          </p>
        </div>
      )}
    </details>
  );
}

export function ReviewedSkill() {
  const [skills, setSkills] = useState<SkillManifest[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    getSkills(controller.signal)
      .then(setSkills)
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : 'The reviewed skill could not be loaded.',
          );
      });
    return () => controller.abort();
  }, []);
  return (
    <details className="reviewed-skill">
      <summary>
        <BookOpen size={16} />
        Reviewed engineering skill
        <ArrowRight size={14} />
      </summary>
      {error && <p role="alert">{error}</p>}
      {!skills && !error && <p>Loading the reviewed manifest…</p>}
      {skills?.map((skill) => (
        <div key={skill.id}>
          <h3>
            {skill.title}
            <small>v{skill.version}</small>
          </h3>
          <p>{skill.description}</p>
          <strong>Permitted tools</strong>
          <div className="skill-tools">
            {skill.allowed_tools.map((tool) => (
              <code key={tool}>{tool}</code>
            ))}
          </div>
          <strong>Required conditions</strong>
          <ul>
            {skill.preconditions.map((condition) => (
              <li key={condition}>{condition}</li>
            ))}
          </ul>
          <strong>Required evidence</strong>
          <ul>
            {skill.postconditions.map((condition) => (
              <li key={condition}>{condition}</li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  );
}
