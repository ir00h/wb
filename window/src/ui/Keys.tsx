export function Keys({
  chords,
  strong = false,
}: {
  readonly chords: readonly (readonly string[])[];
  readonly strong?: boolean;
}) {
  const said = chords.map((caps) => caps.join("")).join(" ");
  return (
    <kbd className={strong ? "keys strong" : "keys"} aria-label={said}>
      {chords.map((caps) => (
        <span key={caps.join("")} className="chord" aria-hidden="true">
          {caps.map((cap) => (
            <span key={cap} className={cap.length > 1 ? "key word" : "key"}>
              {cap}
            </span>
          ))}
        </span>
      ))}
    </kbd>
  );
}
