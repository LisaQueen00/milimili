import { BoundMedia } from './BoundMedia'
import { mediaNames } from './media'
import { Plot, Formula, Dialog } from './widgets'
import { diagramHeight } from './layout'
import { icon } from './Icon'
import { RichText } from './RichText'
import { Suspense } from 'react'
import { createComponentImplementation as implement } from '@a2ui/react'
import { ModalApi, TextApi } from '@a2ui/web_core/catalogs/basic/v1'
import { z } from 'zod'

const label = z.string().min(1).max(64)
const chart = z.object({
  kind: z.enum(['bar', 'line']), labels: z.array(label).min(1).max(128),
  values: z.array(z.number().min(-1e12).max(1e12)).max(128),
}).strict()
const diagram = z.object({
  nodes: z.array(label).min(1).max(32),
  edges: z.array(z.array(z.number().int().nonnegative()).length(2)).max(64),
}).strict()
const table = z.object({
  headers: z.array(label).min(1).max(12),
  rows: z.array(z.array(z.string().max(256)).max(12)).max(100),
}).strict()
const block = z.object({ text: z.string().max(8192) }).strict()

const resource = z.object({resourceId:z.string().uuid()}).strict()

export const extensions = [
  ...mediaNames.map(name=>implement({name,schema:resource},({props})=>
    <BoundMedia kind={name} id={props.resourceId}/>)),
  icon,
  implement(TextApi, ({ props }) => props.text
    ? <span className={props.variant === 'caption' ? 'mail-caption' : undefined}>{props.text}</span> : null),
  implement(ModalApi, ({ props, buildChild }) =>
    <Dialog trigger={buildChild(props.trigger)}>{buildChild(props.content)}</Dialog>),
  implement({ name: 'Markdown', schema: block }, ({ props }) => <RichText text={props.text} />),
  implement({ name: 'CodeBlock', schema: block }, ({ props }) => <pre><code>{props.text}</code></pre>),
  implement({ name: 'Math', schema: z.object({ text: z.string().max(1024) }).strict() },
    ({ props }) => <Suspense fallback={<span className="mail-math" aria-busy="true">…</span>}><Formula text={props.text} /></Suspense>),
  implement({ name: 'Table', schema: table }, ({ props }) =>
    <div className="mail-table"><table>
      <thead><tr>{props.headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
      <tbody>{props.rows.map((row, i) =>
        <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table></div>),
  implement({ name: 'Chart', schema: chart }, ({ props }) =>
    <Suspense fallback={<div className="mail-plot" aria-busy="true" />}><Plot data={props} /></Suspense>),
  implement({ name: 'Diagram', schema: diagram }, ({ props }) =>
    <Suspense fallback={<div className="mail-plot" style={{ height: diagramHeight(props.nodes.length) }} aria-busy="true" />}>
      <Plot data={props} />
    </Suspense>),
]

export type PlotData = z.infer<typeof chart> | z.infer<typeof diagram>
