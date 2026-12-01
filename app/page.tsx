import Image from "next/image";

export default function Home() {
  return <main className="wrap land stack">
    <div className="poster" style={{ maxWidth: 320, margin: "0 auto" }}><Image src="/img/poster.jpg" alt="Ganh Hat O Hop poster" width={720} height={1014} priority style={{ width: "100%", height: "auto", borderRadius: 18 }} /></div>
    <div className="center"><Image src="/img/logo-red.png" alt="" width={270} height={255} style={{ height: 70, width: "auto", margin: "8px auto 0" }} /><div className="but" style={{ fontSize: 30, color: "var(--son)" }}>Gánh hát ô hợp</div></div>
    <a className="big" href="/play"><div className="t">Tôi là người chơi</div><div className="small muted">Nhập mã phòng DM đưa, chọn nhân vật của bạn.</div></a>
    <a className="big dm" href="/dm"><div className="t">Tôi là DM</div><div className="small" style={{ opacity: .8 }}>Mở game, dẫn kịch bản, quản lý fan & âm thanh.</div></a>
  </main>;
}
