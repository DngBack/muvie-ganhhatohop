import Image from "next/image";
import Link from "next/link";
import "./home.css";

function ArrowIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M4.75 12h14.5m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export default function Home() {
  return (
    <main className="home-shell">
      <div className="home-grain" aria-hidden="true" />
      <header className="home-nav">
        <Link className="home-brand" href="/" aria-label="Gánh hát ô hợp, trang chủ">
          <Image src="/img/logo-red.png" alt="" width={270} height={255} priority />
          <span>Gánh hát <i>ô hợp</i></span>
        </Link>
        <span className="home-nav-note"><span className="home-live-dot" /> SÂN KHẤU ĐANG CHỜ BẠN</span>
      </header>

      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-copy">
          <div className="home-kicker"><span /> MỘT VỞ DIỄN, MUÔN VAI HÍ HỎM <span /></div>
          <h1 id="home-title">Đèn đã lên.<br /><em>Vào vai thôi!</em></h1>
          <p className="home-intro">Cùng bạn bè dựng nên một vở kịch chẳng giống ai. Chọn vai, tung hứng và xem đoàn hát của mình đi đến đâu.</p>

          <div className="home-actions">
            <a className="home-action home-action-player" href="/play">
              <span className="home-action-icon" aria-hidden="true">入</span>
              <span className="home-action-copy"><strong>Tôi là người chơi</strong><small>Nhập mã phòng và chọn nhân vật</small></span>
              <ArrowIcon />
            </a>
            <a className="home-action home-action-dm" href="/dm">
              <span className="home-action-icon" aria-hidden="true">幕</span>
              <span className="home-action-copy"><strong>Tôi là DM</strong><small>Mở màn, dẫn chuyện, điều khiển cuộc vui</small></span>
              <ArrowIcon />
            </a>
          </div>
          <div className="home-footnote"><span aria-hidden="true">✳</span> Không cần tập trước. Cứ vui là diễn hay.</div>
        </div>

        <div className="home-art-wrap" aria-label="Áp phích vở diễn Gánh hát ô hợp">
          <div className="home-art-halo" aria-hidden="true" />
          <div className="home-poster-frame">
            <Image className="home-poster" src="/img/poster.jpg" alt="Áp phích Gánh hát ô hợp với đoàn diễn viên đang cùng bước lên sân khấu" width={720} height={1014} priority />
            <span className="home-poster-seal" aria-hidden="true">開<br />演</span>
          </div>
          <div className="home-art-caption"><span>ĐOÀN HÁT</span><i /> <span>THÀNH LẬP HÔM NAY</span></div>
        </div>
      </section>

      <footer className="home-footer"><span>草台班子</span><span className="home-footer-line" /><span>Gánh hát ô hợp</span><span className="home-footer-line" /><span>Màn vui bắt đầu từ đây</span></footer>
    </main>
  );
}
