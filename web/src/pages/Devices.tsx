import { ArrowRightOutlined, CheckCircleFilled, EnvironmentOutlined, SearchOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Empty, Input, Progress, Select, Skeleton, Space, Switch, Tag, Tooltip } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get } from '../api';
import { useAuth } from '../auth';
import InstrumentArt from '../components/InstrumentArt';
import PageHeader from '../components/PageHeader';
import StatusTag from '../components/StatusTag';
import { DEVICE_STATUS } from '../constants';
import { useAsync } from '../hooks';

export default function Devices() {
  const { meta } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [kw, setKw] = useState(params.get('q') ?? '');
  const [categoryId, setCategoryId] = useState<number>();
  const [labId, setLabId] = useState<number>();
  const [status, setStatus] = useState<string>();
  const [qualified, setQualified] = useState(params.get('qualified') === '1');

  const { data, loading } = useAsync(
    () => get<any[]>('/api/devices', { q: kw, categoryId, labId, status, qualified: qualified ? '1' : undefined }),
    [kw, categoryId, labId, status, qualified],
  );

  return (
    <>
      <PageHeader title="设备库" desc="按研究需要查找仪器，查看准入要求与开放排期。" extra={<div className="catalog-count"><b>{data?.length ?? '–'}</b><span>台设备符合条件</span></div>} />
      <section className="catalog-tools">
      <div className="catalog-filter-row">
        <Input
          allowClear
          prefix={<SearchOutlined className="muted" />}
          placeholder="搜索名称、型号或资产编号"
          className="catalog-search"
          maxLength={50}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (!e.target.value) setKw('');
          }}
          onPressEnter={() => setKw(q.trim())}
          onBlur={() => setKw(q.trim())}
        />
        <Select aria-label="筛选实验室" allowClear placeholder="全部实验室" className="catalog-lab" value={labId} onChange={setLabId}
          options={meta?.labs.map((l) => ({ value: l.lab_id, label: l.name }))} />
        <Select aria-label="筛选设备状态" allowClear placeholder="全部状态" className="catalog-status" value={status} onChange={setStatus}
          options={Object.entries(DEVICE_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
        <Space className="qualified-filter">
          <Switch aria-label="只看我有资质的" checked={qualified} onChange={setQualified} size="small" />
          <span>我有资质的</span>
        </Space>
      </div>
      <div className="category-tabs" role="group" aria-label="仪器分类">
        <button className={categoryId === undefined ? 'active' : ''} onClick={() => setCategoryId(undefined)} aria-pressed={categoryId === undefined}>全部仪器</button>
        {meta?.categories.map((c) => <button key={c.category_id} className={categoryId === c.category_id ? 'active' : ''} onClick={() => setCategoryId(c.category_id)} aria-pressed={categoryId === c.category_id}>{c.name}</button>)}
      </div>
      </section>
      <div className="catalog-result-heading"><span>{categoryId ? meta?.categories.find((c) => c.category_id === categoryId)?.name : '全部仪器'}<i> / </i><span className="muted">{loading ? '正在更新' : `${data?.length ?? 0} 台设备`}</span></span><span className="muted"><SafetyCertificateOutlined /> 预约前请确认操作资质</span></div>
      {loading && !data ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : !data?.length ? (
        <Empty style={{ marginTop: 80 }} description="没有符合条件的设备" />
      ) : (
        <div className="device-grid">
          {data.map((d) => (
            <Link key={d.device_id} to={`/devices/${d.device_id}`} className={`device-card ${d.status !== 'available' ? 'disabled' : ''}`}>
              <div className="device-visual" data-family={d.category_name}><div className="device-visual-label"><span>{d.category_name}</span><StatusTag map={DEVICE_STATUS} value={d.status} /></div><InstrumentArt category={d.category_name} /><span className="device-asset mono">{d.asset_no}</span></div>
              <div className="device-card-body">
              <div className="device-top">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="device-name">{d.name}</div>
                  <div className="device-model">{d.model} · {d.manufacturer}</div>
                </div>
              </div>
              <div className="device-meta">
                <span><EnvironmentOutlined /> {d.lab_name} {d.room}</span>
                {d.needs_approval && <Tag color="orange" bordered={false} style={{ margin: 0 }}>需审批</Tag>}
                {d.in_use_now && <Tag color="blue" bordered={false} style={{ margin: 0 }}>正在使用</Tag>}
              </div>
              <div className="req-tags">
                {d.requirements.map((r: any) => (
                  <Tag key={r.cert_type_id} bordered={false} color={d.qualified ? 'success' : 'default'}>
                    {r.name.replace('操作证', '证').replace('准入证', '准入')} ≥ {r.min_level} 级
                  </Tag>
                ))}
                {d.qualified && (
                  <Tooltip title="你具备这台设备要求的全部资质"><span className="qualified-mark"><CheckCircleFilled /> 已具备资质</span></Tooltip>
                )}
              </div>
              <div className="device-foot">
                <Tooltip title="近 30 天实际使用时长 / 开放时长">
                  <Space size={6}>
                    <span>利用率</span>
                    <Progress percent={Number(d.use_rate ?? 0)} size={[54, 4]} showInfo={false} strokeColor="#176451" />
                    <span>{d.use_rate ?? 0}%</span>
                  </Space>
                </Tooltip>
                <span>今日 {d.today_count} 个预约</span>
              </div>
              </div>
              <div className="device-card-action"><span>查看排期与预约</span><ArrowRightOutlined aria-hidden /></div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
