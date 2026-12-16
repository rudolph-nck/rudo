// Original supporting characters for Core Work Hub.
// Artwork is in 300×310 coordinates; Scraps.tsx is intentionally untouched.
export type Guest = 'kitteh' | 'doggo';

export function KittehFigure() {
  return <g>
    <ellipse cx="155" cy="279" rx="96" ry="9" fill="#000" opacity=".09"/>
    <g className="panda-kitteh-tail">
      <path d="M190 231 Q259 245 260 187 Q259 166 241 166" fill="none" stroke="#db91aa" strokeWidth="26" strokeLinecap="round"/>
      <path d="M250 179 L262 191 M245 210 L262 217" stroke="#ad657f" strokeWidth="10" strokeLinecap="round"/>
    </g>
    <ellipse cx="149" cy="221" rx="63" ry="57" fill="#db91aa"/>
    <ellipse cx="141" cy="232" rx="38" ry="40" fill="#f4d6df"/>
    <ellipse cx="110" cy="270" rx="30" ry="13" fill="#ad657f"/>
    <ellipse cx="183" cy="270" rx="27" ry="13" fill="#ad657f"/>
    <path d="M103 218 Q85 247 109 249 M190 213 Q203 239 179 247" stroke="#db91aa" strokeWidth="26" strokeLinecap="round" fill="none"/>
    <path d="M83 116 L70 42 Q72 28 86 39 L137 83 M170 82 L222 36 Q233 31 231 45 L218 116" fill="#db91aa" strokeLinejoin="round"/>
    <path d="M86 92 L84 54 L114 83 M192 83 L218 52 L216 95" fill="#f5b9cf"/>
    <path d="M77 126 L63 144 L80 146 L64 162 L100 160 M221 126 L238 144 L222 147 L239 162 L202 160" fill="#db91aa"/>
    <ellipse cx="150" cy="133" rx="79" ry="64" fill="#db91aa"/>
    <path d="M131 72 L142 100 L150 79 L162 100 L173 74" fill="#ad657f"/>
    <ellipse cx="150" cy="156" rx="48" ry="31" fill="#f4d6df"/>
    <path d="M88 123 Q112 112 139 125 L134 145 Q104 152 91 136 Z M162 125 Q188 112 214 123 L210 136 Q194 151 167 145 Z" fill="#2a2c33"/>
    <g className="panda-guest-eyes">
      <path d="M96 128 Q115 123 132 130 Q126 142 113 139 Q101 138 96 128 M169 130 Q190 123 207 128 Q200 141 185 139 Q175 139 169 130" fill="#d0ce89"/>
      <ellipse cx="120" cy="132" rx="3" ry="9" fill="#2a2c33"/>
      <ellipse cx="193" cy="132" rx="3" ry="9" fill="#2a2c33"/>
    </g>
    <path d="M138 151 Q150 146 162 151 Q162 156 150 162 Q141 158 138 151" fill="#9d4e6b"/>
    <path d="M150 161 Q145 173 134 168 M150 161 Q155 175 168 165" stroke="#2a2c33" strokeWidth="2.5" fill="none" strokeLinecap="round"/>
    <g stroke="#ad657f" strokeWidth="1.8" strokeLinecap="round"><path d="M116 155 L78 148 M117 163 L75 165 M185 155 L223 148 M184 163 L227 165"/></g>
    <path d="M109 188 Q150 198 190 187 L180 202 Q150 212 120 202 Z" fill="#8d879e"/>
    <circle cx="150" cy="205" r="7" fill="#c7aa67"/>
  </g>;
}

export function DoggoFigure() {
  return <g>
    <ellipse cx="150" cy="289" rx="85" ry="8" fill="#000" opacity=".09"/>
    <g className="panda-doggo-tail">
      <path d="M183 234 Q231 235 245 190" stroke="#674333" strokeWidth="12" fill="none" strokeLinecap="round"/>
    </g>
    <path d="M117 225 Q108 249 111 278 M181 225 Q193 249 189 278" stroke="#80573f" strokeWidth="19" strokeLinecap="round" fill="none"/>
    <ellipse cx="108" cy="281" rx="24" ry="9" fill="#51372e"/>
    <ellipse cx="193" cy="281" rx="24" ry="9" fill="#51372e"/>
    <path d="M120 181 Q99 204 115 233 Q126 241 128 253 Q151 265 172 253 Q174 241 185 233 Q200 204 178 181 Z" fill="#80573f"/>
    <path d="M132 191 Q117 215 137 239 L139 246 Q150 252 161 246 L163 239 Q183 215 168 191 Z" fill="#cfb49a"/>
    <path d="M119 218 L117 268 M181 218 L183 268" stroke="#80573f" strokeWidth="15" strokeLinecap="round"/>
    <ellipse cx="115" cy="272" rx="17" ry="8" fill="#51372e"/>
    <ellipse cx="185" cy="272" rx="17" ry="8" fill="#51372e"/>
    <path d="M128 237 Q134 239 138 238 M172 237 Q166 239 162 238" stroke="#674333" strokeWidth="2" opacity=".7" fill="none"/>
    <path d="M103 83 Q67 61 52 93 Q29 149 64 177 Q86 178 105 117 Z" fill="#51372e"/>
    <path d="M197 83 Q232 61 246 92 Q271 145 238 177 Q213 178 195 117 Z" fill="#51372e"/>
    <ellipse cx="150" cy="130" rx="79" ry="70" fill="#80573f"/>
    <path d="M139 62 Q154 57 167 64 L173 115 Q157 136 150 127 L130 111 Z" fill="#cfb49a"/>
    <ellipse cx="109" cy="120" rx="29" ry="30" fill="#5c4034"/>
    <g className="panda-guest-eyes">
      <ellipse cx="109" cy="120" rx="17" ry="20" fill="#f3f4f6"/>
      <ellipse cx="189" cy="120" rx="17" ry="20" fill="#f3f4f6"/>
      <ellipse cx="116" cy="124" rx="9" ry="12" fill="#2a2c33"/>
      <ellipse cx="193" cy="124" rx="9" ry="12" fill="#2a2c33"/>
      <circle cx="113" cy="119" r="3" fill="#fff"/>
      <circle cx="190" cy="119" r="3" fill="#fff"/>
    </g>
    <path d="M94 92 Q106 83 120 90 M178 90 Q192 82 203 91" stroke="#51372e" strokeWidth="5" fill="none" strokeLinecap="round"/>
    <ellipse cx="150" cy="162" rx="51" ry="33" fill="#cfb49a"/>
    <path d="M122 166 Q151 184 179 165 Q173 194 151 196 Q128 194 122 166" fill="#2a2c33"/>
    <path d="M145 181 Q154 176 165 181 L164 197 Q153 210 145 197 Z" fill="#f4a3b4"/>
    <ellipse cx="150" cy="149" rx="23" ry="14" fill="#2a2c33"/>
    <ellipse cx="142" cy="144" rx="7" ry="3" fill="#646570"/>
    <g fill="#80573f"><circle cx="116" cy="158" r="2"/><circle cx="122" cy="164" r="2"/><circle cx="184" cy="158" r="2"/><circle cx="178" cy="164" r="2"/></g>
    <path d="M116 190 Q150 203 184 190 L181 204 Q150 216 119 204 Z" fill="#527d78"/>
    <path d="M150 208 L139 218 L150 228 L161 218 Z" fill="#d9b86c"/>
  </g>;
}

export function GuestVisit({ guest, reason }: { guest: Guest; reason: string }) {
  return <g transform="translate(451 153) scale(.42)" aria-hidden="true">
    <g className="panda-guest-enter">
      {guest === 'kitteh' ? <KittehFigure /> : <DoggoFigure />}
      <text x="150" y="306" fontSize="25" textAnchor="middle" fontWeight="800" fill="currentColor">
        {guest === 'kitteh' ? 'Kitteh' : 'Doggo'}
      </text>
      <title>{reason}</title>
    </g>
  </g>;
}
