/** Controles de la corrida del port: play, pausa, reinicio, velocidad, pausa automática, exportar e importar. */
import { useEffect, useRef, useState } from 'react';
import { SPEEDS, type CaianiCoordinator } from '../../capsule/caianiCoordinator';
import { downloadCaianiRunFile, parseCaianiRunFile } from '../../run/caianiRunFile';

export function CaianiRunControls({ coordinator }: { coordinator: CaianiCoordinator }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [stopDraft, setStopDraft] = useState(String(coordinator.stopAt ?? ''));
  // Si la pausa automática cambia desde afuera (p. ej. un script de prueba), el campo la muestra.
  useEffect(() => {
    setStopDraft(coordinator.stopAt === null ? '' : String(coordinator.stopAt));
  }, [coordinator.stopAt]);
  const busy = coordinator.loading || coordinator.replayUntil !== null;
  const tick = coordinator.tick;

  const onImport = async (file: File) => {
    try {
      if (!coordinator.start) throw new Error('Las cápsulas no están cargadas');
      await coordinator.importRun(parseCaianiRunFile(JSON.parse(await file.text()), coordinator.start));
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <header className="controls">
      <h1>Petri</h1>
      <span className="muted">Caiani et al. (2016), semilla 1, desde el trimestre 200</span>
      <button data-testid="play" disabled={busy} onClick={() => coordinator.setRunning(!coordinator.running)}>
        {coordinator.running ? '❚❚ Pausa' : '▶ Play'}
      </button>
      <button disabled={coordinator.replayUntil !== null} onClick={() => void coordinator.reset()} title="Vuelve las dos cápsulas al trimestre 200, sin perillas">
        Reiniciar
      </button>
      <label>
        Velocidad{' '}
        <select value={coordinator.speed} onChange={(e) => coordinator.setSpeed(Number(e.target.value))}>
          {SPEEDS.map((s, i) => (
            <option key={s.label} value={i}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label title="Pausa sola al terminar este trimestre (vacío: no para)">
        Pausa en el trimestre{' '}
        <input
          className="stop-at"
          value={stopDraft}
          inputMode="numeric"
          onChange={(e) => {
            const v = e.target.value.trim();
            setStopDraft(v);
            if (v === '') coordinator.setStopAt(null);
            else if (/^\d+$/.test(v)) coordinator.setStopAt(Number(v));
          }}
        />
      </label>
      <span className="tick" data-testid="tick">
        {coordinator.replayUntil !== null ? `Reproduciendo: trimestre ${tick} de ${coordinator.replayUntil}` : `Trimestre ${tick} (año ${Math.floor(tick / 4)})`}
      </span>
      <span className="spacer" />
      <button
        data-testid="export"
        disabled={busy}
        onClick={async () => {
          try {
            downloadCaianiRunFile(await coordinator.exportRun());
          } catch (err) {
            alert(err instanceof Error ? err.message : String(err));
          }
        }}
      >
        Exportar corrida
      </button>
      <button data-testid="import" disabled={busy} onClick={() => fileInput.current?.click()}>
        Importar
      </button>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onImport(file);
        }}
      />
    </header>
  );
}
