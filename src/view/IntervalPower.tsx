import type { PowerAnalysis } from '../domain/interval-power'

const reasons:Record<NonNullable<PowerAnalysis['reason']>,string>={
  'no-plan':'This workout has no structured intervals.',
  'no-target':'This workout has no saved wattage targets.',
  'no-laps':'The imported ride has no usable FIT lap boundaries.',
  alignment:'The FIT laps could not be matched reliably to the planned workout.',
  coverage:'Some intervals lack a verified end or enough power readings to assess them.'
}
const labels={met:'Met',partial:'Partially met',unknown:'Unable to assess'}
const intervalLabels={met:'Met','off-target':'Outside target',short:'Ended early',unknown:'Unable to assess'}
function intervalTime(seconds:number){
  return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`
}
export function IntervalPower({analysis,modified}:{analysis:PowerAnalysis;modified?:boolean}){
  return <section className="inset">
    <h3>Interval power</h3>
    <p><strong>{modified?'Modified by rider':labels[analysis.status]}</strong>
      {analysis.alignment!=='none'&&<> · Matched by {analysis.alignment==='workout-steps'?'FIT workout steps':'FIT lap durations'}</>}
    </p>
    {analysis.reason&&<p>{reasons[analysis.reason]}</p>}
    {analysis.intervals.length>0&&<div className="interval-table-scroll" tabIndex={0} role="region" aria-label="Planned and recorded intervals">
      <table className="interval-table">
        <thead><tr><th scope="col">Interval</th><th scope="col">Target</th><th scope="col">Average</th><th scope="col">Recorded / planned</th><th scope="col">In range / measured</th><th scope="col">Result</th></tr></thead>
        <tbody>{analysis.intervals.map((interval,index)=><tr key={index}>
          <th scope="row">{index+1}</th><td>{interval.targetLow}–{interval.targetHigh} W</td>
          <td>{interval.averageWatts==null?'—':`${interval.averageWatts} W`}</td>
          <td>{interval.recordedSeconds==null?'—':intervalTime(interval.recordedSeconds)} / {intervalTime(interval.plannedSeconds)}</td>
          <td>{interval.inRangeSeconds==null||interval.coveredSeconds==null?'—':`${intervalTime(interval.inRangeSeconds)} / ${intervalTime(interval.coveredSeconds)}`}</td>
          <td>{intervalLabels[interval.status]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>
}
