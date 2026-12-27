import { DownloadOutlined } from '@ant-design/icons';
import { Button, Card, Col, Row, Segmented, Table, Tag } from 'antd';
import { useMemo, useState } from 'react';
import { get } from '../../api';
import { useAuth } from '../../auth';
import Chart from '../../components/Chart';
import PageHeader from '../../components/PageHeader';
import { WEEKDAY } from '../../constants';
import { useAsync } from '../../hooks';
import { tz } from '../../time';

const PRIMARY = '#176451';

/** 把表格数据导出为 CSV（带 BOM，Excel 打开不乱码） */
function exportCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const text = '\ufeff' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Stats() {
  const { isSys } = useAuth();
  const [days, setDays] = useState(30);
  const util = useAsync(() => get<any[]>('/api/stats/utilization'), []);
  const trend = useAsync(() => get<any[]>('/api/stats/trend', { days }), [days]);
  const heat = useAsync(() => get<any[]>('/api/stats/heatmap'), []);
  const vio = useAsync(() => get<any[]>('/api/stats/violations'), []);
  const top = useAsync(() => get<any[]>('/api/stats/top-users'), []);

  const trendOpt = useMemo(() => {
    const rows = trend.data ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
      grid: { left: 40, right: 44, top: 56, bottom: 24 },
      xAxis: { type: 'category', data: rows.map((r) => tz(r.day).format('M/D')), axisTick: { show: false }, axisLine: { lineStyle: { color: '#d1d5db' } } },
      yAxis: [
        { type: 'value', name: '预约数', splitLine: { lineStyle: { color: '#f1f3f6' } } },
        { type: 'value', name: '机时', splitLine: { show: false } },
      ],
      series: [
        { name: '完成', type: 'bar', stack: 'n', data: rows.map((r) => r.n_completed), itemStyle: { color: PRIMARY }, barMaxWidth: 14 },
        { name: '爽约', type: 'bar', stack: 'n', data: rows.map((r) => r.n_no_show), itemStyle: { color: '#b68544' } },
        { name: '取消/撤销', type: 'bar', stack: 'n', data: rows.map((r) => r.n_cancelled), itemStyle: { color: '#cbd5e1' } },
        { name: '实际机时（小时）', type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none', data: rows.map((r) => r.used_hours), lineStyle: { color: '#23745b', width: 2 }, itemStyle: { color: '#23745b' } },
      ],
    };
  }, [trend.data]);

  const utilOpt = useMemo(() => {
    const rows = [...(util.data ?? [])].sort((a, b) => (a.use_rate ?? 0) - (b.use_rate ?? 0));
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v}%` },
      grid: { left: 150, right: 30, top: 10, bottom: 20 },
      xAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' }, splitLine: { lineStyle: { color: '#f1f3f6' } } },
      yAxis: { type: 'category', data: rows.map((r) => r.name), axisTick: { show: false }, axisLine: { show: false } },
      series: [{ type: 'bar', data: rows.map((r) => r.use_rate ?? 0), itemStyle: { color: PRIMARY, borderRadius: [0, 4, 4, 0] }, barMaxWidth: 14,
        label: { show: true, position: 'right', formatter: '{c}%', color: '#6b7280', fontSize: 11 } }],
    };
  }, [util.data]);

  const heatOpt = useMemo(() => {
    const rows = heat.data ?? [];
    const hours = Array.from({ length: 16 }, (_, i) => i + 8);
    const max = Math.max(1, ...rows.map((r) => r.busy_hours));
    return {
      tooltip: { formatter: (p: any) => `${WEEKDAY[p.value[1] + 1]} ${hours[p.value[0]]}:00<br/>占用 ${p.value[2]} 机时` },
      grid: { left: 44, right: 20, top: 10, bottom: 50 },
      xAxis: { type: 'category', data: hours.map((h) => `${h}时`), splitArea: { show: true }, axisTick: { show: false } },
      yAxis: { type: 'category', data: WEEKDAY.slice(1), inverse: true, axisTick: { show: false } },
      visualMap: { min: 0, max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 120, itemWidth: 10,
        inRange: { color: ['#f4f7ee', '#c9d9bd', '#82a279', '#176451', '#234d35'] }, text: ['繁忙', '空闲'] },
      series: [{ type: 'heatmap', data: rows.filter((r) => r.hour >= 8).map((r) => [r.hour - 8, r.weekday - 1, r.busy_hours]),
        itemStyle: { borderColor: '#fff', borderWidth: 2, borderRadius: 3 } }],
    };
  }, [heat.data]);

  const vioOpt = useMemo(() => ({
    tooltip: { trigger: 'item', formatter: '{b}：{c} 条（{d}%）' },
    legend: { orient: 'vertical', right: 10, top: 'middle', icon: 'circle' },
    series: [{
      type: 'pie', radius: ['48%', '72%'], center: ['36%', '50%'], itemStyle: { borderColor: '#fff', borderWidth: 2 },
      label: { show: false }, data: (vio.data ?? []).filter((v) => v.n > 0).map((v) => ({ name: v.name, value: v.n })),
      color: ['#b68544', '#176451', '#8a713e', '#ba4842', '#427480'],
    }],
  }), [vio.data]);

  return (
    <>
      <PageHeader title="统计报表" desc={isSys ? "全校实验室 · 利用率与预约趋势每 10 分钟更新，机时排行按近 30 天统计。" : "所负责的实验室 · 利用率与预约趋势每 10 分钟更新，机时排行按近 30 天统计。"} />
      <Card title="预约趋势" style={{ marginBottom: 16 }}
        extra={<Segmented size="small" value={days} onChange={(v) => setDays(v as number)} options={[{ value: 14, label: '14 天' }, { value: 30, label: '30 天' }, { value: 60, label: '60 天' }]} />}>
        <Chart option={trendOpt} height={300} />
      </Card>
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Card title="近 30 天设备利用率" extra={<span className="muted" style={{ fontSize: 12 }}>实际使用时长 / 开放时长</span>} style={{ marginBottom: 16 }}>
            <Chart option={utilOpt} height={Math.max(260, (util.data?.length ?? 10) * 26)} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="近 90 天各时段繁忙程度" style={{ marginBottom: 16 }}>
            <Chart option={heatOpt} height={300} />
          </Card>
          <Card title="近期违规构成" style={{ marginBottom: 16 }}>
            <Chart option={vioOpt} height={220} />
          </Card>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} xl={14}>
          <Card title="设备明细（近 30 天）" styles={{ body: { padding: 0 } }}
            extra={<Button size="small" icon={<DownloadOutlined />} disabled={!util.data?.length}
              onClick={() => exportCsv(`设备利用率_${tz().format('YYYYMMDD')}.csv`,
                ['设备', '实验室', '分类', '预约数', '完成数', '爽约数', '开放分钟', '使用分钟', '利用率%', '爽约率%'],
                (util.data ?? []).map((d) => [d.name, d.lab_name, d.category_name, d.n_total, d.n_completed, d.n_no_show, d.open_min, d.used_min, d.use_rate, d.no_show_rate]))}>导出 CSV</Button>}>
            <Table
              scroll={{ x: 'max-content' }}
              rowKey="device_id"
              size="small"
              loading={util.loading}
              dataSource={util.data}
              pagination={false}
              columns={[
                { title: '设备', dataIndex: 'name' },
                { title: '实验室', dataIndex: 'lab_name' },
                { title: '预约', dataIndex: 'n_total', sorter: (a: any, b: any) => a.n_total - b.n_total },
                { title: '机时', dataIndex: 'used_min', render: (v) => `${(v / 60).toFixed(1)} h`, sorter: (a: any, b: any) => a.used_min - b.used_min },
                { title: '利用率', dataIndex: 'use_rate', render: (v) => `${v ?? 0}%`, sorter: (a: any, b: any) => (a.use_rate ?? 0) - (b.use_rate ?? 0) },
                { title: '爽约率', dataIndex: 'no_show_rate', render: (v) => (v ? <Tag color={v >= 10 ? 'red' : 'orange'} bordered={false}>{v}%</Tag> : '0%') },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card title="近 30 天机时排行" styles={{ body: { padding: 0 } }}>
            <Table
              scroll={{ x: 'max-content' }}
              rowKey="user_id"
              size="small"
              loading={top.loading}
              dataSource={top.data}
              pagination={false}
              columns={[
                { title: '#', render: (_, __, i) => i + 1, width: 40 },
                { title: '用户', render: (_, u: any) => <span>{u.name} <span className="muted" style={{ fontSize: 12 }}>{u.account}</span></span> },
                { title: '院系', dataIndex: 'dept_name' },
                { title: '机时', dataIndex: 'hours', render: (v) => `${v} h` },
                { title: '次数', dataIndex: 'n' },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
