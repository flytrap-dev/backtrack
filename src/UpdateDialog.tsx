import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { api, type Offer } from "./api";
import { Dialog } from "./ui";

type Stage =
  | { name: "checking" }
  | { name: "current" }
  | { name: "offer"; offer: Offer }
  | { name: "installing"; share: number | null }
  | { name: "failed"; reason: string };

export function UpdateDialog({ version, onClose }: { version: string; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ name: "checking" });
  const fail = (error: unknown) => setStage({ name: "failed", reason: String(error) });

  const check = useCallback(() => {
    setStage({ name: "checking" });
    api.checkUpdate().then((offer) => setStage(offer ? { name: "offer", offer } : { name: "current" }), fail);
  }, []);

  useEffect(check, [check]);
  useEffect(() => {
    const stop = listen<number | null>("update-progress", ({ payload }) => setStage((current) => (current.name === "installing" ? { name: "installing", share: payload } : current)));
    return () => void stop.then((run) => run());
  }, []);

  const install = () => {
    setStage({ name: "installing", share: null });
    api.installUpdate().catch(fail);
  };
  const busy = stage.name === "installing";

  return (
    <Dialog title="Updates" onClose={() => !busy && onClose()}>
      {stage.name === "checking" && <p>Checking for a newer version...</p>}
      {stage.name === "current" && <p>You have the latest version, {version}.</p>}
      {stage.name === "failed" && <p className="problem">{stage.reason}</p>}
      {stage.name === "offer" && (
        <>
          <p>Version {stage.offer.version} is ready. You have {version}.</p>
          {stage.offer.notes && <pre className="notes">{stage.offer.notes}</pre>}
          <p className="hint">Backtrack closes, updates and opens again. Your settings and recordings stay.</p>
        </>
      )}
      {stage.name === "installing" && (
        <>
          <p>{stage.share !== null && stage.share >= 1 ? "Starting setup. Approve the Windows prompt to continue." : "Downloading the update..."}</p>
          <span className="tape update-progress"><i style={{ transform: `scaleX(${Math.min(1, stage.share ?? 0)})` }} /></span>
        </>
      )}
      {!busy && (
        <footer>
          <button className="button" onClick={onClose}>{stage.name === "offer" ? "Not now" : "Close"}</button>
          {stage.name === "offer" && <button className="button accent" onClick={install}>Update now</button>}
          {stage.name === "failed" && <button className="button accent" onClick={check}>Check again</button>}
        </footer>
      )}
    </Dialog>
  );
}
