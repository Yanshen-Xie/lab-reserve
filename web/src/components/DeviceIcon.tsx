import { BugOutlined, BulbOutlined, ExperimentOutlined, FireOutlined, FunnelPlotOutlined, RadarChartOutlined, ScanOutlined } from '@ant-design/icons';

const MAP: Record<string, { icon: JSX.Element }> = {
  电子显微镜: { icon: <ScanOutlined /> },
  扫描探针: { icon: <RadarChartOutlined /> },
  'X 射线分析': { icon: <ExperimentOutlined /> },
  光谱仪器: { icon: <BulbOutlined /> },
  色谱质谱: { icon: <FunnelPlotOutlined /> },
  生物成像与分析: { icon: <BugOutlined /> },
  热分析: { icon: <FireOutlined /> },
};

export default function DeviceIcon({ category, size = 44 }: { category: string; size?: number }) {
  const m = MAP[category] ?? MAP['电子显微镜'];
  return (
    <div className="device-avatar" style={{ width: size, height: size, fontSize: size * 0.45 }}>
      {m.icon}
    </div>
  );
}
