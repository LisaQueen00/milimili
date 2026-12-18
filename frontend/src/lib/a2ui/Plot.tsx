import { useEffect, useRef } from 'react'
import { init, use as register } from 'echarts/core'
import { BarChart, LineChart, GraphChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { diagramHeight } from './layout'
import type { PlotData } from './extensions'

register([BarChart, LineChart, GraphChart, GridComponent, SVGRenderer])

export default function Plot({ data }: { data: PlotData }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current!
    let chart: ReturnType<typeof init> | undefined
    function draw() {
      try {
        render()
      } catch {
        chart?.dispose()
        chart = undefined
        el.textContent = '图表暂时无法显示'
      }
    }
    function render() {
      if (!el.isConnected || !el.clientWidth || !el.clientHeight) return
      if (chart) chart.resize()
      else chart = init(el, undefined, { renderer: 'svg' })
      const style = getComputedStyle(el)
      const color = style.getPropertyValue('--primary').trim()
      const border = style.getPropertyValue('--border').trim()
      const label = { color: style.color, hideOverlap: true, fontSize: Math.round(parseFloat(style.fontSize) * .85) }
      chart.setOption({
        animation: false, color: [color], textStyle: { color: style.color, fontFamily: style.fontFamily },
        ...('nodes' in data ? {
          series: [{
            type: 'graph', layout: 'circular', silent: true, symbolSize: 14,
            top: 16, bottom: 36, left: '20%', right: '20%',
            label: { ...label, show: true, position: 'bottom', width: el.clientWidth / 3, overflow: 'truncate' },
            labelLayout: { hideOverlap: true }, lineStyle: { color, width: 2 },
            data: data.nodes.map((name, i) => ({ name, id: String(i) })),
            links: data.edges.map(([source, target]) => ({ source, target })),
          }],
        } : {
          grid: { top: 16, bottom: 8, left: 4, right: 12, containLabel: true },
          xAxis: {
            type: 'category', data: data.labels, axisTick: { show: false },
            axisLine: { lineStyle: { color: border } },
            axisLabel: { ...label, width: el.clientWidth / 4, overflow: 'truncate' },
          },
          yAxis: { type: 'value', splitNumber: 4, axisLabel: label,
            splitLine: { lineStyle: { color: border, type: 'dashed' } } },
          series: [{ type: data.kind, data: data.values, silent: true,
            ...(data.kind === 'bar' ? { barMaxWidth: 36, itemStyle: { borderRadius: [6, 6, 0, 0] } } : {}) }],
        }),
      })
    }
    const theme = new MutationObserver(draw)
    theme.observe(el.closest('[data-theme]') ?? document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const size = new ResizeObserver(draw)
    size.observe(el)
    return () => {
      size.disconnect()
      theme.disconnect()
      chart?.dispose()
    }
  }, [data])
  return <div ref={host} className="mail-plot" role="img"
    style={'nodes' in data ? { height: diagramHeight(data.nodes.length) } : undefined}
    aria-label={'nodes' in data ? data.nodes.join('、') : data.labels.map((v, i) => v + ' ' + data.values[i]).join('、')} />
}
