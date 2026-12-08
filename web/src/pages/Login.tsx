import { ArrowRightOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { App, Button, Divider, Form, Input } from 'antd';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import InstrumentArt from '../components/InstrumentArt';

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
        <div className="login-brand">
          <img src="/sysu-emblem.png" alt="中山大学校徽" />
          <div><b>中山大学</b><span>SUN YAT-SEN UNIVERSITY</span></div>
          <i /><div><b>精仪约</b><span>精密仪器共享与预约</span></div>
        </div>
        <div className="login-story">
          <div className="eyebrow">LABORATORY INSTRUMENT RESERVATION</div>
          <h1>高校实验室<br />精密设备预约系统</h1>
          <p>仪器开放共享，让实验安排井然有序。</p>
          <div className="login-instrument"><div className="instrument-annotation">精密表征<span>PRECISION & RESEARCH</span></div><InstrumentArt /><span className="instrument-number">01 / INSTRUMENTS</span></div>
          <div className="login-process"><span><b>01</b> 资质准入</span><span><b>02</b> 时段预约</span><span><b>03</b> 规范使用</span></div>
        </div>
        <div className="login-art-footer"><span>开放共享 · 服务科研</span><span>精仪约</span></div>
      </div>
      <div className="login-form-side">
        <div className="login-card">
          <div className="login-mobile-brand"><img src="/sysu-emblem.png" alt="中山大学校徽" /><span>精仪约</span></div>
          <span className="eyebrow">欢迎使用精仪约</span>
          <h2>账号登录</h2>
          <div className="muted login-form-desc">使用学号或工号，进入你的科研工作台。</div>
          <Form form={form} layout="vertical" size="large" onFinish={submit} requiredMark={false}>
            <Form.Item name="account" label="账号" rules={[{ required: true, message: '请输入学号或工号' }]}>
              <Input prefix={<UserOutlined className="muted" />} placeholder="学号 / 工号" autoComplete="username" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password prefix={<LockOutlined className="muted" />} placeholder="密码" autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={loading}>
              登录 <ArrowRightOutlined aria-hidden />
            </Button>
          </Form>
          <Divider plain>演示身份快速填入</Divider>
          <div className="demo-accounts">
            {DEMO.map((d) => (
              <button key={d.account} className="demo-account" onClick={() => form.setFieldsValue({ account: d.account, password: '123456' })}><span><b>{d.label}</b><span>{d.name}</span></span><ArrowRightOutlined aria-hidden /></button>
            ))}
          </div>
          <p className="demo-password">演示账号密码均为 123456</p>
          <div className="login-course">数据库系统原理 · 课程设计</div>
        </div>
      </div>
    </div>
  );
}
