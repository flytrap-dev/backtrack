import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { WindowButtons } from "./App";
import type { Settings } from "./api";
import { KeyField } from "./SettingsDialog";
import { SourcePicker } from "./SourcePicker";
import { spring, Toggle } from "./ui";

export function Welcome({ settings, update }: { settings: Settings; update: (change: Partial<Settings>) => Promise<void> }) {
  const [step, setStep] = useState(0);
  const steps = [
    {
      title: "Pick what to record",
      text: "You can switch to another display or a single window at any time.",
      body: <SourcePicker settings={settings} window={null} update={update} onError={() => undefined} />,
    },
    {
      title: "Choose the sound",
      text: "Computer audio and your microphone are mixed into the video.",
      body: (
        <>
          <div className="setting"><span><b>Computer audio</b><small>Games, music and calls</small></span><Toggle label="Computer audio" on={settings.system_audio} onChange={(system_audio) => void update({ system_audio })} /></div>
          <div className="setting"><span><b>Microphone</b><small>Off until you turn it on</small></span><Toggle label="Microphone" on={settings.microphone} onChange={(microphone) => void update({ microphone })} /></div>
        </>
      ),
    },
    {
      title: "Never miss a moment",
      text: "Instant clips keeps the last 30 seconds in memory while Backtrack runs. Nothing is written to disk until you press the shortcut.",
      body: (
        <>
          <div className="setting"><span><b>Instant clips</b><small>You can pause it from the library</small></span><Toggle label="Instant clips" on={settings.instant_clips} onChange={(instant_clips) => void update({ instant_clips })} /></div>
          <div className="setting"><span><b>Save clip</b><small>Click to change</small></span><KeyField label="save clip" value={settings.hotkeys.clip} onChange={(clip) => void update({ hotkeys: { ...settings.hotkeys, clip } })} /></div>
        </>
      ),
    },
  ];
  const current = steps[step];
  const last = step === steps.length - 1;
  return (
    <motion.div className="welcome" exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
      <header className="topbar" data-tauri-drag-region><span className="spring" /><WindowButtons /></header>
      <div>
        <div className="progress" aria-label={`Step ${step + 1} of ${steps.length}`}>{steps.map((item, index) => <i key={item.title} className={index <= step ? "on" : ""} />)}</div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.section key={step} initial={{ opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18, transition: { duration: 0.1 } }} transition={spring}>
            <h1>{current.title}</h1>
            <p>{current.text}</p>
            <div className="welcome-body">{current.body}</div>
          </motion.section>
        </AnimatePresence>
        <footer>
          {step > 0 && <button className="button ghost" onClick={() => setStep(step - 1)}>Back</button>}
          <span className="spring" />
          <button className="button accent" onClick={() => (last ? void update({ welcomed: true }) : setStep(step + 1))}>{last ? "Open library" : "Continue"}</button>
        </footer>
      </div>
    </motion.div>
  );
}
