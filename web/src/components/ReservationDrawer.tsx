import { Alert, Button, Descriptions, Drawer, Empty, Space, Spin, Tag, Timeline } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { RES_STATUS, VIO_STATUS } from '../constants';
import { fmtDateTime, fmtRange } from '../time';
import StatusTag from './StatusTag';

const DOT: Record<string, string> = {
  pending: 'orange', offered: 'purple', approved: 'green', in_use: 'blue', completed: 'gray',
  cancelled: 'gray', rejected: 'red', no_show: 'red', expired: 'gray', revoked: 'red',
};

/** 预约详情：基本信息 + 状态流转时间线 + 关联的违规记录 */
export default function ReservationDrawer({ resId, onClose }: { resId: number | null; onClose: () => void }) {
  const [d, setD] = useState<any>();
  const [err, setErr] = useState<string>();
  const nav = useNavigate();

  useEffect(() => {
    setD(undefined);
    setErr(undefined);
    if (resId) get(`/api/reservations/${resId}`).then(setD).catch((e) => setErr(e.message));
  }, [resId]);

  return (
    <Drawer open={!!resId} onClose={onClose} width={520} title={resId ? `预约详情 #${resId}` : ''}>
      {err && <Alert type="error" message={err} />}
      {!d && !err && <Spin />}
      {d && (
        <Space direction="vertical" size={20} style={{ width: '100%' }}>
          <Descriptions column={1} size="small" labelStyle={{ width: 96 }}>
            <Descriptions.Item label="设备">
              <a onClick={() => nav(`/devices/${d.device_id}`)}>{d.device_name}</a>
              <span className="muted" style={{ marginLeft: 8 }}>{d.asset_no}</span>
            </Descriptions.Item>
            <Descriptions.Item label="地点">{d.lab_name} · {d.building} {d.room}</Descriptions.Item>
            <Descriptions.Item label="时段">{fmtRange(d.start_at, d.end_at)}</Descriptions.Item>
            <Descriptions.Item label="状态"><StatusTag map={RES_STATUS} value={d.status} /></Descriptions.Item>
            <Descriptions.Item label="预约人">{d.user_name}（{d.user_account}，{d.user_dept}）</Descriptions.Item>
            <Descriptions.Item label="用途">{d.purpose}</Descriptions.Item>
            {d.wait_id && <Descriptions.Item label="来源"><Tag color="purple" bordered={false}>候补顺延</Tag></Descriptions.Item>}
            {d.offer_expires_at && d.status === 'offered' && (
              <Descriptions.Item label="确认截止">{fmtDateTime(d.offer_expires_at)}</Descriptions.Item>
            )}
            {d.reviewer_name && (
              <Descriptions.Item label="审批">{d.reviewer_name} · {fmtDateTime(d.reviewed_at)}{d.review_comment ? `（${d.review_comment}）` : ''}</Descriptions.Item>
            )}
            {d.check_in_at && <Descriptions.Item label="签到">{fmtDateTime(d.check_in_at)}</Descriptions.Item>}
            {d.check_out_at && <Descriptions.Item label="签退">{fmtDateTime(d.check_out_at)}</Descriptions.Item>}
            {d.cancel_reason && <Descriptions.Item label="说明">{d.cancel_reason}</Descriptions.Item>}
          </Descriptions>
          <div>
            <div className="section-title">状态流转</div>
            <Timeline
              items={d.logs.map((l: any) => ({
                color: DOT[l.to_status] ?? 'gray',
                children: (
                  <div>
                    <div>
                      <StatusTag map={RES_STATUS} value={l.to_status} />
                      <span style={{ marginLeft: 8 }}>{l.note}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      {fmtDateTime(l.changed_at)} · {l.changed_by_name ?? '系统自动处理'}
                    </div>
                  </div>
                ),
              }))}
            />
          </div>
          <div>
            <div className="section-title">关联违规</div>
            {d.violations.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无" />
            ) : (
              d.violations.map((v: any) => (
                <div key={v.vio_id} className="card-soft" style={{ padding: 10, marginBottom: 8 }}>
                  <Space>
                    <b>{v.type_name}</b>
                    <Tag color="red" bordered={false}>{v.points} 分</Tag>
                    <StatusTag map={VIO_STATUS} value={v.status} />
                  </Space>
                  <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{v.description}</div>
                </div>
              ))
            )}
          </div>
          <Button onClick={onClose} block>关闭</Button>
        </Space>
      )}
    </Drawer>
  );
}
