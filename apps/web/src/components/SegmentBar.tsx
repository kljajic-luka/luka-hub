/** The three steps of a running job (ADR 0065): a bar in three parts with their names. */
export function SegmentBar({ step, steps }: { step: 0 | 1 | 2; steps: readonly string[] }) {
  return (
    <>
      <div className="glance-seg" aria-hidden>
        {[0, 1, 2].map((i) => (
          <i key={i} data-step={i < step ? "done" : i === step ? "now" : "todo"} />
        ))}
      </div>
      <div className="glance-names" aria-hidden>
        {steps.map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>
    </>
  );
}
