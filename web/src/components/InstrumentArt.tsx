const TYPES: Record<string, string> = {
  电子显微镜: 'microscope', 扫描探针: 'probe', 'X 射线分析': 'xray',
  光谱仪器: 'spectrum', 色谱质谱: 'chromatography', 生物成像与分析: 'bio', 热分析: 'thermal',
};

export default function InstrumentArt({ category = '电子显微镜', className = '' }: { category?: string; className?: string }) {
  const type = TYPES[category] ?? 'microscope';
  return (
    <svg className={`instrument-art ${className}`} viewBox="0 0 320 190" fill="none" aria-hidden="true">
      <path d="M28 157H292M55 165H266" stroke="currentColor" opacity=".18" />
      <g stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
        {type === 'microscope' && <>
          <path d="M99 149V96L113 81H177L190 96V149" fill="var(--art-body)" />
          <path d="M125 81V41H165V81M132 41V29H158V41" fill="var(--art-body)" />
          <path d="M137 29V19H153V29M145 45V73M127 51H163M127 65H163" />
          <rect x="110" y="101" width="68" height="35" rx="3" fill="var(--art-window)" />
          <path d="M139 101V113H151V101M145 114V123M124 126H164M99 141H190M114 149V157M175 149V157" />
          <circle cx="175" cy="92" r="3" fill="currentColor" />
          <path d="M190 139H205V93H214M240 120V143M221 145H260" />
          <rect x="211" y="81" width="59" height="40" rx="3" fill="var(--art-body)" />
          <rect x="217" y="87" width="47" height="27" rx="1" fill="var(--art-screen)" />
          <path d="M225 107L232 99L238 104L245 93L256 99" stroke="var(--art-signal)" />
          <path d="M211 149H270L278 156H204L211 149Z" fill="var(--art-body)" />
        </>}
        {type === 'probe' && <>
          <path d="M74 140H245L256 156H62L74 140Z" fill="var(--art-body)" />
          <path d="M85 140V71H229V140" fill="var(--art-body)" />
          <path d="M96 71V58H218V71M107 58V45H207V58M122 45V33H192V45" />
          <rect x="103" y="83" width="108" height="44" rx="2" fill="var(--art-window)" />
          <path d="M137 84L163 95L155 106M155 106V114M126 117H185M118 132H199" />
          <circle cx="229" cy="148" r="2" fill="currentColor" />
        </>}
        {type === 'xray' && <>
          <rect x="67" y="47" width="184" height="108" rx="6" fill="var(--art-body)" />
          <rect x="80" y="59" width="123" height="76" rx="3" fill="var(--art-window)" />
          <circle cx="142" cy="99" r="25" /><circle cx="142" cy="99" r="8" />
          <path d="M119 89L142 99L165 84M142 99V120M121 67H165M216 72H239M216 81H233M80 144H203M83 156V161M235 156V161" />
          <rect x="215" y="103" width="24" height="21" rx="2" fill="var(--art-screen)" />
          <circle cx="227" cy="139" r="3" fill="var(--art-signal)" />
        </>}
        {type === 'spectrum' && <>
          <path d="M66 111L87 75H232L253 111V155H66V111Z" fill="var(--art-body)" />
          <path d="M66 111H253M98 75V57H152V75M105 57V48H145V57M130 48V32H167V48M159 32V24" />
          <rect x="82" y="119" width="67" height="24" rx="2" fill="var(--art-screen)" />
          <path d="M89 136L98 134L104 124L111 136L119 130L128 135L140 133" stroke="var(--art-signal)" />
          <path d="M172 126H232M172 134H232M172 142H232M85 155V161M233 155V161" />
          <rect x="174" y="84" width="48" height="18" rx="2" fill="var(--art-window)" />
        </>}
        {type === 'chromatography' && <>
          <rect x="75" y="51" width="69" height="105" rx="3" fill="var(--art-body)" />
          <rect x="150" y="77" width="100" height="79" rx="3" fill="var(--art-body)" />
          <path d="M75 79H144M75 103H144M75 128H144M87 62H109M87 89H109M87 113H109M87 139H109" />
          <path d="M91 51V29H104V51M115 51V29H128V51M89 29H106M113 29H130M144 98H150" fill="var(--art-window)" />
          <rect x="163" y="89" width="74" height="38" rx="2" fill="var(--art-screen)" />
          <path d="M170 119H180L186 98L191 119H203L207 108L212 119H231" stroke="var(--art-signal)" />
          <path d="M165 139H233M165 146H233" />
        </>}
        {type === 'bio' && <>
          <path d="M112 144L133 120H193L217 148V157H98V148L112 144Z" fill="var(--art-body)" />
          <path d="M176 121V59H204V73H190V134M126 118V100H167M136 100V83L172 47L190 65L153 101" fill="var(--art-body)" />
          <path d="M174 48L163 36L173 26L194 48M144 111H173M119 121H172" />
          <circle cx="188" cy="96" r="10" fill="var(--art-window)" /><circle cx="188" cy="96" r="4" />
          <path d="M118 147H197M127 157V162M197 157V162" />
        </>}
        {type === 'thermal' && <>
          <rect x="68" y="91" width="185" height="65" rx="4" fill="var(--art-body)" />
          <path d="M90 91V62C90 52 100 46 111 46H169C180 46 190 52 190 62V91" fill="var(--art-body)" />
          <path d="M103 46V35H178V46M115 35V27H165V35M90 72H190" />
          <path d="M126 61V79M140 61V79M154 61V79" opacity=".6" />
          <rect x="198" y="105" width="41" height="26" rx="2" fill="var(--art-screen)" />
          <path d="M205 124L212 115L218 120L232 111" stroke="var(--art-signal)" />
          <path d="M84 110H174M84 119H174M84 128H174M84 137H174M83 156V161M235 156V161" />
        </>}
      </g>
      <g fill="currentColor" opacity=".38"><circle cx="48" cy="86" r="2" /><circle cx="274" cy="52" r="2" /><path d="M44 48H54M49 43V53M267 129H277M272 124V134" stroke="currentColor" /></g>
    </svg>
  );
}
