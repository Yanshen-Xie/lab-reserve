import { CheckCircleFilled, EnvironmentOutlined, SearchOutlined } from '@ant-design/icons';
import { Empty, Input, Progress, Select, Skeleton, Space, Switch, Tag, Tooltip } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { useAuth } from '../auth';
import DeviceIcon from '../components/DeviceIcon';
import PageHeader from '../components/PageHeader';
import StatusTag from '../components/StatusTag';
import { DEVICE_STATUS } from '../constants';
import { useAsync } from '../hooks';

export default function Devices() {
  const { meta } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [kw, setKw] = useState('');
  const [categoryId, setCategoryId] = useState<number>();
  const [labId, setLabId] = useState<number>();
  const [status, setStatus] = useState<string>();
  const [qualified, setQualified] = useState(false);

  const { data, loading } = useAsync(
    () => get<any[]>('/api/devices', { q: kw, categoryId, labId, status, qualified: qualified ? '1' : undefined }),
    [kw, categoryId, labId, status, qualified],
  );

  return (
    <>
      <PageHeader title="设备库" desc={`共 ${data?.length ?? 0} 台设备 · 点击设备查看排期并预约`} />
      <div className="filter-bar">
        <Input
          allowClear
          prefix={<SearchOutlined className="muted" />}
          placeholder="搜索名称、型号或资产编号"
          style={{ width: 260 }}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (!e.target.value) setKw('');
          }}
          onPressEnter={() => setKw(q.trim())}
          onBlur={() => setKw(q.trim())}
        />
        <Select allowClear placeholder="全部分类" style={{ width: 150 }} value={categoryId} onChange={setCategoryId}
          options={meta?.categories.map((c) => ({ value: c.category_id, label: c.name }))} />
        <Select allowClear placeholder="全部实验室" style={{ width: 170 }} value={labId} onChange={setLabId}
          options={meta?.labs.map((l) => ({ value: l.lab_id, label: l.name }))} />
        <Select allowClear placeholder="全部状态" style={{ width: 120 }} value={status} onChange={setStatus}
          options={Object.entries(DEVICE_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
        <Space style={{ marginLeft: 4 }}>
          <Switch checked={qualified} onChange={setQualified} size="small" />
          <span>只看我有资质的</span>
        </Space>
      </div>
      {loading && !data ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : !data?.length ? (
        <Empty style={{ marginTop: 80 }} description="没有符合条件的设备" />
      ) : (
        <div className="device-grid">
          {data.map((d) => (
            <div key={d.device_id} className={`device-card ${d.status !== 'available' ? 'disabled' : ''}`} onClick={() => nav(`/devices/${d.device_id}`)}>
              <div className="device-top">
                <DeviceIcon category={d.category_name} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="device-name">{d.name}</div>
                  <div className="device-model">{d.model} · {d.manufacturer}</div>
                </div>
                <StatusTag map={DEVICE_STATUS} value={d.status} />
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
                  <Tooltip title="你具备这台设备要求的全部资质">
                    <CheckCircleFilled style={{ color: '#16a34a' }} />
                  </Tooltip>
                )}
              </div>
              <div className="device-foot">
                <Tooltip title="近 30 天实际使用时长 / 开放时长">
                  <Space size={6}>
                    <span>利用率</span>
                    <Progress percent={Number(d.use_rate ?? 0)} size={[90, 6]} showInfo={false} strokeColor="#2f5bea" />
                    <span>{d.use_rate ?? 0}%</span>
                  </Space>
                </Tooltip>
                <span>今日 {d.today_count} 个预约</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
