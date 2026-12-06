import { CalendarOutlined, LineChartOutlined, LockOutlined, SafetyCertificateOutlined, UserOutlined } from '@ant-design/icons';
import { App, Button, Divider, Form, Input } from 'antd';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

const DEMO = [
  { account: '24310101', label: '学生', name: '张一鸣 · 材料学院' },
  { account: 'T1002', label: '教师', name: '赵敏 · 化学学院' },
  { account: 'lab_chen', label: '设备管理员', name: '陈立群 · 电镜室' },
  { account: 'admin', label: '系统管理员', name: '周海宁' },
];

export default function Login() {
  const { me, login } = useAuth();
  const { message } = App.useApp();
  const nav = useNavigate();
  const loc = useLocation();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  if (me) return <Navigate to="/" replace />;

  const submit = async (v: { account: string; password: string }) => {
    setLoading(true);
    try {
      await login(v.account.trim(), v.password);
      nav((loc.state as { from?: string } | null)?.from ?? '/', { replace: true });
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      <div className="login-art">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/favicon.svg" alt="" width={36} />
          <span style={{ fontSize: 18, fontWeight: 600, letterSpacing: 1 }}>精仪约</span>
        </div>
        <div>
          <h1>让每一台精密仪器<br />都用在需要它的地方</h1>
          <p>校级大型仪器共享平台：资质分级准入、时段冲突自动拦截、取消后候补自动顺延。</p>
          <div className="login-feature">
            <div className="ico"><SafetyCertificateOutlined /></div>
            <div><b>按操作证等级准入</b><span>电镜、核磁、质谱等设备按证书等级开放，证书过期自动失效</span></div>
          </div>
          <div className="login-feature">
            <div className="ico"><CalendarOutlined /></div>
            <div><b>周排期拖选预约</b><span>占用时段由数据库排他约束保证不重叠，满了可以排队候补</span></div>
          </div>
          <div className="login-feature">
            <div className="ico"><LineChartOutlined /></div>
            <div><b>使用统计与信用管理</b><span>签到签退记录实际机时，爽约、超时累计扣分自动暂停预约</span></div>
          </div>
        </div>
        <svg width="100%" height="120" viewBox="0 0 520 120" style={{ opacity: 0.35 }}>
          {Array.from({ length: 7 }).map((_, c) => (
            <g key={c}>
              {Array.from({ length: 4 }).map((__, r) => (
                <rect key={r} x={c * 74} y={r * 30} width={66} height={24} rx={5}
                  fill={(c * 3 + r * 5) % 7 < 3 ? '#ffffff' : 'rgba(255,255,255,0.25)'} />
              ))}
            </g>
          ))}
        </svg>
      </div>
      <div className="login-form-side">
        <div className="login-card">
          <h2>登录</h2>
          <div className="muted" style={{ marginBottom: 24 }}>使用学号或工号登录</div>
          <Form form={form} layout="vertical" size="large" onFinish={submit} requiredMark={false}>
            <Form.Item name="account" label="账号" rules={[{ required: true, message: '请输入学号或工号' }]}>
              <Input prefix={<UserOutlined className="muted" />} placeholder="学号 / 工号" autoComplete="username" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password prefix={<LockOutlined className="muted" />} placeholder="密码" autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={loading}>
              登录
            </Button>
          </Form>
          <Divider plain style={{ fontSize: 12, color: '#9ca3af' }}>演示账号（密码均为 123456）</Divider>
          <div className="demo-accounts">
            {DEMO.map((d) => (
              <div key={d.account} className="demo-account" onClick={() => form.setFieldsValue({ account: d.account, password: '123456' })}>
                <b>{d.label}</b>
                <span>{d.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
