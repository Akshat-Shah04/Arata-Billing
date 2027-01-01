import Icon from "./Icon";

/** The mark of a bill that was made by a repeat bill, the same in every list. */
export default function RepeatTag({ on = true }: { on?: boolean }) {
  if (!on) return null;
  return (
    <span className="badge repeat" title="Made by a repeat bill">
      <Icon name="repeat" />
      Repeat
    </span>
  );
}
