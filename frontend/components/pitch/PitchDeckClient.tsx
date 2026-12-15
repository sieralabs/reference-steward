"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import "./pitch.css";
import {
  PITCH_DECK_META,
  PITCH_SLIDES,
  type PitchSlide,
} from "../../lib/pitch-deck-content";

export function PitchDeckClient() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [viewMode, setViewMode] = useState<"stage" | "all">("stage");
  const [showNotes, setShowNotes] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const total = PITCH_SLIDES.length;
  const activeSlide = PITCH_SLIDES[activeIndex] ?? PITCH_SLIDES[0];

  const goTo = useCallback(
    (index: number, preserveSlideControlFocus?: "prev" | "next") => {
      const clamped = Math.max(0, Math.min(total - 1, index));
      setActiveIndex(clamped);
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          const nextSlide = PITCH_SLIDES[clamped];
          const section = nextSlide
            ? document.getElementById(`slide-${nextSlide.id}`)
            : null;
          if (!section) return;
          const isNarrowViewport = window.matchMedia(
            "(max-width: 1080px)",
          ).matches;
          if (isNarrowViewport) {
            const siteHeader = document.querySelector<HTMLElement>(
              ".pitch-page-shell > header",
            );
            const headerOffset = siteHeader
              ? Math.ceil(siteHeader.getBoundingClientRect().height) + 12
              : 88;
            section.style.scrollMarginTop = `${headerOffset}px`;
            section.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          if (!preserveSlideControlFocus) return;
          const selector =
            preserveSlideControlFocus === "next"
              ? clamped < total - 1
                ? "button.slide-inline-btn.is-next"
                : "button.slide-inline-btn:not(:disabled)"
              : clamped > 0
                ? "button.slide-inline-btn:not(.is-next):not(:disabled)"
                : "button.slide-inline-btn.is-next";
          const heading = section.querySelector<HTMLElement>(".slide-heading");
          if (isNarrowViewport) {
            heading?.focus({ preventScroll: true });
            return;
          }
          const targetBtn = section.querySelector<HTMLButtonElement>(selector);
          if (targetBtn && !targetBtn.disabled) {
            targetBtn.focus({ preventScroll: true });
            return;
          }
          heading?.focus({ preventScroll: true });
        });
      }
    },
    [total],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (viewMode !== "stage") return;
      const currentSlideEl = document.getElementById(`slide-${activeSlide.id}`);
      const focusInsideSlide = Boolean(
        currentSlideEl &&
        document.activeElement &&
        currentSlideEl.contains(document.activeElement),
      );
      if (event.key === "ArrowRight" || event.key === "PageDown") {
        event.preventDefault();
        goTo(activeIndex + 1, focusInsideSlide ? "next" : undefined);
      } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        goTo(activeIndex - 1, focusInsideSlide ? "prev" : undefined);
      } else if (event.key === "Home") {
        event.preventDefault();
        goTo(0, focusInsideSlide ? "prev" : undefined);
      } else if (event.key === "End") {
        event.preventDefault();
        goTo(total - 1, focusInsideSlide ? "next" : undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, activeSlide.id, goTo, total, viewMode]);

  const handleCopyCurl = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCurl(true);
      window.setTimeout(() => setCopiedCurl(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const renderSlideBody = (slide: PitchSlide) => {
    switch (slide.layout) {
      case "cover":
        return (
          <div className="slide-cover-grid">
            <div className="slide-cover-copy">
              <div className="slide-pill-row">
                {slide.badges.map((badge) => (
                  <span key={badge} className="slide-meta-pill">
                    {badge}
                  </span>
                ))}
              </div>
              <div className="slide-action-row no-print">
                {slide.ctaLinks.map((cta) =>
                  cta.href === "/api/docs" ? (
                    <a
                      key={cta.href}
                      href={cta.href}
                      className={`pitch-btn${cta.primary ? " primary" : ""}`}
                    >
                      {cta.label}
                    </a>
                  ) : (
                    <Link
                      key={cta.href}
                      href={cta.href}
                      className={`pitch-btn${cta.primary ? " primary" : ""}`}
                    >
                      {cta.label}
                    </Link>
                  ),
                )}
              </div>
            </div>

            <div className="cover-score-card" aria-label="Live feed proof card">
              <div className="cover-score-top">
                <div>
                  <span className="cover-token-kicker">
                    {slide.highlightProof.label}
                  </span>
                  <h3>{slide.highlightProof.headline}</h3>
                  <small>{slide.highlightProof.subline}</small>
                </div>
                <div className="cover-score-ring">
                  <strong>{slide.highlightProof.metric}</strong>
                  <span>{slide.highlightProof.metricUnit}</span>
                </div>
              </div>
              <p className="cover-verdict-badge">
                ● {slide.highlightProof.badge}
              </p>
              <ul className="cover-check-list">
                {slide.highlightProof.checks.map((item) => (
                  <li key={item}>
                    <span aria-hidden="true">✓</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        );

      case "cards-3":
        return (
          <div className="slide-stack">
            <div className="slide-cards-3">
              {slide.cards.map((card) => (
                <article
                  key={card.title}
                  className={`slide-card tone-${card.tone ?? "neutral"}`}
                >
                  {card.kicker && (
                    <span className="slide-card-kicker">{card.kicker}</span>
                  )}
                  <h3>{card.title}</h3>
                  <p>{card.body}</p>
                  {card.code && <code>{card.code}</code>}
                </article>
              ))}
            </div>
            {slide.callout && (
              <div
                className={`slide-callout tone-${slide.callout.tone ?? "lavender"}`}
              >
                <strong>{slide.callout.label}</strong>
                <span>{slide.callout.text}</span>
              </div>
            )}
          </div>
        );

      case "rules":
        return (
          <div className="slide-scoring-grid">
            <div className="slide-weights-col">
              <div className="weights-head">
                <span>GUARDRAIL RULE</span>
                <span>DEFAULT</span>
                <span>ENFORCEMENT</span>
              </div>
              {slide.rules.map((row) => (
                <div key={row.label} className={`weight-row tone-${row.tone}`}>
                  <span className="weight-label">{row.label}</span>
                  <strong className="weight-pts">{row.threshold}</strong>
                  <span className="weight-out">{row.outcome}</span>
                </div>
              ))}
              <p className="slide-formula-note">{slide.formulaNote}</p>
            </div>

            <div className="slide-benchmarks-col" aria-label="Live policies">
              <span className="slide-sub-kicker">
                SIGNED PRODUCTION POLICIES (4 LIVE)
              </span>
              <div className="benchmark-mini-list">
                {slide.policies.map((item) => (
                  <div key={item.id} className="benchmark-mini-card">
                    <div className="benchmark-mini-head">
                      <strong>
                        {item.pair} <small>· {item.pools}</small>
                      </strong>
                      <span className={`verdict-chip tone-${item.tone}`}>
                        {item.badge}
                      </span>
                    </div>
                    <div className="benchmark-mini-sub">
                      <code>{item.mintShort}</code>
                      <span>{item.note}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );

      case "grid-2x2":
        return (
          <div className="slide-stack">
            <div className="slide-grid-2x2">
              {slide.cards.map((card) => (
                <article
                  key={card.title}
                  className={`slide-card tone-${card.tone ?? "neutral"}`}
                >
                  {card.kicker && (
                    <span className="slide-card-kicker">{card.kicker}</span>
                  )}
                  <h3>{card.title}</h3>
                  <p>{card.body}</p>
                  {card.code && <code>{card.code}</code>}
                </article>
              ))}
            </div>
            <div className="slide-bounds-row">
              {slide.bounds.map((stat) => (
                <div
                  key={stat.label}
                  className={`bound-pill tone-${stat.tone ?? "neutral"}`}
                >
                  <span>{stat.label}</span>
                  <strong>{stat.value}</strong>
                </div>
              ))}
            </div>
          </div>
        );

      case "api-terminal":
        return (
          <div className="slide-api-grid">
            <div className="slide-api-steps">
              {slide.steps.map((step) => (
                <article key={step.title} className="slide-step-card">
                  {step.kicker && (
                    <span className="slide-card-kicker">{step.kicker}</span>
                  )}
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                  {step.code && <code>{step.code}</code>}
                </article>
              ))}
            </div>

            <div
              className="slide-terminal-box"
              aria-label="Live Feed API sample"
            >
              <div className="terminal-top">
                <div className="terminal-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </div>
                <span className="terminal-title">{slide.terminalTitle}</span>
                <button
                  type="button"
                  className="terminal-copy-btn no-print"
                  onClick={() => void handleCopyCurl(slide.curlCommand)}
                >
                  {copiedCurl ? "Copied ✓" : "Copy cURL"}
                </button>
              </div>
              <pre className="terminal-cmd">{slide.curlCommand}</pre>
              <pre className="terminal-json">{slide.sampleJson}</pre>
            </div>
          </div>
        );

      case "pricing-settlement":
        return (
          <div className="slide-stack">
            <div className="slide-tiers-4">
              {slide.tiers.map((tier) => (
                <article
                  key={tier.name}
                  className={`slide-tier-card${tier.featured ? " is-featured" : ""}`}
                >
                  <h3>{tier.name}</h3>
                  <div className="slide-tier-price">{tier.price}</div>
                  <div className="slide-tier-meta">
                    {tier.rpm} · {tier.quota}
                  </div>
                  <p>{tier.note}</p>
                </article>
              ))}
            </div>
            <div className="settlement-strip">
              {slide.settlementSteps.map((step) => (
                <div key={step} className="settlement-step">
                  {step}
                </div>
              ))}
            </div>
          </div>
        );

      case "moat-proof":
        return (
          <div className="slide-stack">
            <div className="moat-table-wrap">
              <table className="moat-table">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th>Typical Aggregators</th>
                    <th>Raw Pool Pollers</th>
                    <th>Reference Steward</th>
                  </tr>
                </thead>
                <tbody>
                  {slide.rows.map((row) => (
                    <tr key={row.capability}>
                      <td>
                        <strong>{row.capability}</strong>
                      </td>
                      <td>{row.aggregators}</td>
                      <td>{row.pollers}</td>
                      <td className="moat-win">{row.steward}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="slide-bounds-row">
              {slide.proofMetrics.map((stat) => (
                <div
                  key={stat.label}
                  className={`bound-pill tone-${stat.tone ?? "neutral"}`}
                >
                  <span>{stat.label}</span>
                  <strong>{stat.value}</strong>
                </div>
              ))}
            </div>
          </div>
        );

      case "roadmap-cta":
        return (
          <div className="slide-stack">
            <div className="roadmap-columns">
              <div className="roadmap-cards">
                {slide.shipped.map((item) => (
                  <article
                    key={item.title}
                    className={`slide-card tone-${item.tone ?? "mint"}`}
                  >
                    {item.kicker && (
                      <span className="slide-card-kicker">{item.kicker}</span>
                    )}
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </article>
                ))}
              </div>
              <div className="roadmap-cards">
                {slide.nextUp.map((item) => (
                  <article
                    key={item.title}
                    className={`slide-card tone-${item.tone ?? "neutral"}`}
                  >
                    {item.kicker && (
                      <span className="slide-card-kicker">{item.kicker}</span>
                    )}
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </article>
                ))}
              </div>
            </div>
            <div className="roadmap-actions-bar no-print">
              {slide.actions.map((act) =>
                act.external ? (
                  <a
                    key={act.href}
                    href={act.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={`pitch-btn${act.primary ? " primary" : ""}`}
                  >
                    {act.label}
                  </a>
                ) : act.href === "/api/docs" ? (
                  <a
                    key={act.href}
                    href={act.href}
                    className={`pitch-btn${act.primary ? " primary" : ""}`}
                  >
                    {act.label}
                  </a>
                ) : (
                  <Link
                    key={act.href}
                    href={act.href}
                    className={`pitch-btn${act.primary ? " primary" : ""}`}
                  >
                    {act.label}
                  </Link>
                ),
              )}
            </div>
          </div>
        );
    }
  };

  const renderSlideFrame = (
    slide: PitchSlide,
    idx: number,
    isActive: boolean,
  ) => {
    const progressPct = Math.round(((idx + 1) / total) * 100);
    return (
      <section
        key={slide.id}
        id={`slide-${slide.id}`}
        aria-label={`Slide ${slide.number}: ${slide.navLabel}`}
        className={`slide-frame${isActive ? " is-stage-active" : ""}`}
      >
        {viewMode === "stage" && (
          <>
            <button
              type="button"
              className="slide-edge-arrow is-prev no-print"
              aria-label="Previous slide"
              disabled={idx === 0}
              onClick={() => goTo(idx - 1, "prev")}
            >
              ‹
            </button>
            <button
              type="button"
              className="slide-edge-arrow is-next no-print"
              aria-label="Next slide"
              disabled={idx === total - 1}
              onClick={() => goTo(idx + 1, "next")}
            >
              ›
            </button>
          </>
        )}

        <header className="slide-frame-head">
          <div className="slide-title-group">
            <p className="slide-kicker">{slide.kicker}</p>
            <h2 className="slide-heading" tabIndex={-1}>
              {slide.title}
            </h2>
            <p className="slide-subtitle">{slide.subtitle}</p>
          </div>
          <div className="slide-counter-badge">
            <span>SLIDE</span>
            <strong>
              {slide.number} / {String(total).padStart(2, "0")}
            </strong>
          </div>
        </header>

        <div className="slide-body">{renderSlideBody(slide)}</div>

        <footer className="slide-frame-foot">
          <span className="slide-foot-meta">
            {PITCH_DECK_META.product} · {PITCH_DECK_META.track}
          </span>
          {viewMode === "stage" && (
            <div className="slide-inline-nav no-print">
              <button
                type="button"
                className="slide-inline-btn"
                disabled={idx === 0}
                onClick={() => goTo(idx - 1, "prev")}
              >
                ← Prev
              </button>
              <div className="slide-inline-progress" aria-hidden="true">
                <div
                  className="slide-inline-progress-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="slide-inline-count">
                {idx + 1}/{total}
              </span>
              <button
                type="button"
                className="slide-inline-btn is-next"
                disabled={idx === total - 1}
                onClick={() => goTo(idx + 1, "next")}
              >
                Next →
              </button>
            </div>
          )}
        </footer>
      </section>
    );
  };

  return (
    <div className="pitch-shell">
      <div className="deck-toolbar no-print">
        <div className="deck-toolbar-left">
          <p className="deck-kicker">
            <span className="deck-live-dot" aria-hidden="true" />
            <span>
              {PITCH_DECK_META.product} · Pitch Deck ({total} slides)
            </span>
          </p>
          <span className="deck-score-pill">
            Fixed 16:9 Canvas · Unified Height
          </span>
        </div>

        <div className="deck-toolbar-actions">
          <div
            className="deck-mode-group"
            role="group"
            aria-label="Deck view mode"
          >
            <button
              type="button"
              className={`deck-mode-btn${viewMode === "stage" ? " is-active" : ""}`}
              onClick={() => setViewMode("stage")}
            >
              Stage View
            </button>
            <button
              type="button"
              className={`deck-mode-btn${viewMode === "all" ? " is-active" : ""}`}
              onClick={() => setViewMode("all")}
            >
              All Slides
            </button>
          </div>
          {viewMode === "stage" && (
            <button
              type="button"
              className={`deck-tool-btn${showNotes ? " is-active" : ""}`}
              onClick={() => setShowNotes((v) => !v)}
            >
              {showNotes ? "Hide Notes" : "Speaker Notes"}
            </button>
          )}
          <button
            type="button"
            className="deck-print-btn"
            onClick={() => window.print()}
          >
            Print / PDF
          </button>
        </div>
      </div>

      {viewMode === "stage" && (
        <nav className="deck-slide-pills no-print" aria-label="Slide selector">
          {PITCH_SLIDES.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              className={`deck-slide-pill${idx === activeIndex ? " is-active" : ""}`}
              onClick={() => goTo(idx)}
              aria-current={idx === activeIndex ? "step" : undefined}
            >
              <span>{slide.number}</span>
              <strong>{slide.navLabel}</strong>
            </button>
          ))}
        </nav>
      )}

      <div
        className={viewMode === "all" ? "deck-all-slides" : "deck-stage-list"}
      >
        {PITCH_SLIDES.map((slide, idx) =>
          renderSlideFrame(slide, idx, idx === activeIndex),
        )}
      </div>

      {viewMode === "stage" && showNotes && (
        <aside
          className="deck-notes-drawer no-print"
          aria-label="Speaker notes"
        >
          <span className="slide-card-kicker">
            SPEAKER NOTES · SLIDE {activeSlide.number}
          </span>
          <p>{activeSlide.speakerNote}</p>
        </aside>
      )}
    </div>
  );
}
