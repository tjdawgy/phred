// Health tab (D46): Sleep (full card with sparkline), Heart, Weight (→ Weight screen),
// today's check-in summaries and the Check-ins row (→ the 14-day list), and the Labs row (→ Labs).
import type { SyncController } from '../coros/useSync';
import { hoursMinutes, usualRhr } from '../readiness';
import { asleepHours, clockTime, series, type TodayData } from '../today/model';
import { useTodayData } from '../today/useTodayData';
import { Sparkline } from '../ui/Sparkline';
import { hasSleep, isLowHrv, isNotWorn } from '../util/display';
import { CheckinSummaries } from './Checkins';
import { LabsRow } from './Labs';
import { WeightCard } from './Weight';

export function Health({ s }: { s: SyncController }) {
  const data = useTodayData(s.version);
  return (
    <main className="tab-page">
      <h1>Health</h1>
      {data && <SleepCard data={data} />}
      {data && <HeartCard data={data} usual={usualRhr(data.days.slice(1))} />}
      <WeightCard version={s.version} />
      <CheckinSummaries version={s.version} />
      <LabsRow version={s.version} />
    </main>
  );
}

export function SleepCard({ data }: { data: TodayData }) {
  const night = data.days[0];
  const ok = hasSleep(night.sleep) && !isNotWorn(night.daily, night.sleep) && night.sleep!.asleepMin;
  const target = data.sleepTargetMin;
  const spark = <Sparkline values={series(data.days, 7, asleepHours)} label="Hours asleep, last 7 nights" />;
  if (!ok) {
    return (
      <section className="card">
        <h2 className="card-title">Sleep</h2>
        <p className="muted empty">No sleep data for last night</p>
        <div className="spark-row">
          <span className="label">7 nights</span>
          {spark}
        </div>
      </section>
    );
  }
  const sl = night.sleep!;
  const asleep = sl.asleepMin!;
  const bed = clockTime(sl.sleepStartLocal ?? sl.sleepStart);
  const wake = clockTime(sl.sleepEndLocal ?? sl.sleepEnd);
  return (
    <section className="card">
      <h2 className="card-title">Sleep</h2>
      <div className="split">
        <div>
          <div className="big-value">{hoursMinutes(asleep)}</div>
          <div className="label">asleep · goal {hoursMinutes(target)}</div>
        </div>
        <div className="right">
          <div className="big-value">{sl.sleepScore ?? '—'}</div>
          <div className="label">sleep score</div>
        </div>
      </div>
      <div className="bar" role="progressbar" aria-valuenow={Math.round((asleep / target) * 100)}>
        <div style={{ width: `${Math.min(100, (asleep / target) * 100)}%` }} />
      </div>
      {bed && wake && (
        <div className="muted times">
          {bed} → {wake}
        </div>
      )}
      <div className="spark-row">
        <span className="label">7 nights</span>
        {spark}
      </div>
    </section>
  );
}

export function HeartCard({ data, usual }: { data: TodayData; usual: number | null }) {
  const d = data.days[0].daily;
  const rhr = d?.rhr ?? null;
  const diff = rhr != null && usual != null ? Math.round(rhr - usual) : null;
  const diffText = diff == null ? null : diff === 0 ? 'same as usual' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} vs usual`;
  const diffColor = diff == null ? undefined : diff >= 5 ? 'var(--c-low)' : diff >= 3 ? 'var(--c-moderate)' : 'var(--c-good)';
  const status = d?.hrvStatus ?? null;
  const statusColor = !status ? undefined : isLowHrv(status) ? 'var(--c-low)' : status === 'Normal' || status === 'Above' ? 'var(--c-good)' : 'var(--c-muted)';
  return (
    <section className="card">
      <h2 className="card-title">Heart</h2>
      <div className="grid2">
        <div className="stat">
          <div className="label">Resting HR</div>
          <div className="value">
            {rhr ?? '—'}
            {rhr != null && <span className="unit"> bpm</span>}
          </div>
          <div className="sub" style={{ color: diffColor }}>
            {diffText ?? (usual == null ? 'no usual yet' : '')}
            {usual != null && <span className="muted"> · usual {Math.round(usual)}</span>}
          </div>
          <Sparkline values={series(data.days, 7, (x) => x.daily?.rhr)} label="Resting HR, last 7 days" />
        </div>
        <div className="stat">
          <div className="label">HRV</div>
          <div className="value">
            {d?.hrvAvg ?? '—'}
            {d?.hrvAvg != null && <span className="unit"> ms</span>}
          </div>
          <div className="sub" style={{ color: statusColor }}>
            {status ?? ''}
          </div>
          <Sparkline values={series(data.days, 7, (x) => x.daily?.hrvAvg)} label="HRV, last 7 days" />
        </div>
      </div>
    </section>
  );
}

