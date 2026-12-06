import { BugOutlined, BulbOutlined, ExperimentOutlined, FireOutlined, FunnelPlotOutlined, RadarChartOutlined, ScanOutlined } from '@ant-design/icons';

const MAP: Record<string, { icon: JSX.Element; color: string; bg: string }> = {
  电子显微镜: { icon: <ScanOutlined />, color: '#2f5bea', bg: '#eef2ff' },
  扫描探针: { icon: <RadarChartOutlined />, color: '#0891b2', bg: '#e0f7fa' },
  'X 射线分析': { icon: <ExperimentOutlined />, color: '#7c3aed', bg: '#f3e8ff' },
  光谱仪器: { icon: <BulbOutlined />, color: '#d97706', bg: '#fff4e0' },
  色谱质谱: { icon: <FunnelPlotOutlined />, color: '#16a34a', bg: '#e8f7ee' },
  生物成像与分析: { icon: <BugOutlined />, color: '#db2777', bg: '#fdeaf3' },
  热分析: { icon: <FireOutlined />, color: '#dc2626', bg: '#fee2e2' },
};

export default function DeviceIcon({ category, size = 44 }: { category: string; size?: number }) {
  const m = MAP[category] ?? MAP['电子显微镜'];
  return (
    <div className="device-avatar" style={{ color: m.color, background: m.bg, width: size, height: size, fontSize: size * 0.45 }}>
      {m.icon}
    </div>
  );
}
