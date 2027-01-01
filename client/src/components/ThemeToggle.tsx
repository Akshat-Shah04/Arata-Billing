import { applyTheme, useTheme, useThemeChoice } from "../theme";
import Icon from "./Icon";
import Segmented from "./Segmented";

/** The switch in the top bar: shows the sun in the dark and the moon in the light. */
export default function ThemeToggle() {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return <button type="button" className="round-btn" onClick={() => applyTheme(next)} aria-label={`Change to the ${next} look`} title={`Change to the ${next} look`}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>;
}

/** In Settings, with the choice to follow the computer. */
export function ThemeChooser() {
  const choice = useThemeChoice();
  return <Segmented label="Light or dark" value={choice} onChange={applyTheme} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "As this computer" }]} />;
}
