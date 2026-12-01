# Phát hành ứng dụng desktop

Ứng dụng Tauri 2 nhúng giao diện Vite và chơi chung phòng với bản web qua Axum và LiveKit. Windows x64 dùng bộ cài NSIS với WebView2 Evergreen. Linux x64 dùng AppImage để kiểm thử nội bộ.

## Cấu hình bản build

Build từ checkout sạch vì Vite đóng gói cả `assets/`, gồm ảnh cá nhân nếu có trên máy. Giữ identifier `games.18h40.desktop`, cấu hình origin WebView và khóa localStorage qua các phiên bản để giữ phiên phòng khi cập nhật.

| Biến | Giá trị cần cấp |
| --- | --- |
| `DESKTOP_PUBLIC_ORIGIN` | Origin HTTPS công khai của bản web cùng server, có `/ws` và `/r/:code`. |
| `DESKTOP_LIVEKIT_ORIGIN` | Origin HTTPS của LiveKit nếu khác origin game. Ví dụ, `LIVEKIT_PUBLIC_URL=wss://voice.example` tương ứng với `https://voice.example`. |
| `DESKTOP_UPDATER_ENDPOINT` | URL HTTPS của feed `latest.json`. Dùng URL riêng cho thử nghiệm và phát hành ổn định. |
| `DESKTOP_UPDATER_PUBLIC_KEY` | Toàn bộ nội dung file `.pub` do Tauri tạo. |
| `TAURI_SIGNING_PRIVATE_KEY` | Nội dung khóa riêng tương ứng. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Mật khẩu của khóa riêng nếu có. |

Dùng `pnpm --filter web tauri signer generate --write-keys <đường-dẫn-ngoài-repo>` để tạo cặp khóa. Dùng cặp khóa thử nghiệm riêng, giữ bản sao khóa phát hành ngoài CI và cấp khóa riêng cùng mật khẩu qua secret. [Ký gói cập nhật Tauri](https://v2.tauri.app/plugin/updater/#signing-updates)

Sau khi cấp các biến cho tiến trình, chạy `pnpm install --frozen-lockfile` và `pnpm --filter web desktop:build`. Đầu ra nằm dưới `apps/web/src-tauri/target/<target>/release/bundle/`. Cần công cụ build native của từng hệ điều hành. Trên Linux, dùng distro mục tiêu và kiểm tra WebKitGTK, GStreamer cùng khả năng chạy AppImage. [Các phụ thuộc Tauri](https://v2.tauri.app/start/prerequisites/) · [AppImage và GStreamer](https://v2.tauri.app/distribute/appimage/#multimedia-support-via-gstreamer)

Đo header `Origin` của bắt tay WebSocket từ bộ cài thật qua reverse proxy hoặc DevTools. Với Compose staging, `STAGING_DESKTOP_ORIGIN` nhận một origin WebView cụ thể, ví dụ `https://tauri.localhost`, hoặc để trống. Giá trị `null`, wildcard và danh sách phân cách bằng dấu phẩy bị từ chối. Nếu WebView gửi origin opaque, cần tìm cách cấu hình origin cụ thể trước khi mở kết nối trên server đích.

Kiểm tra CSP trên bộ cài với cấu hình game và LiveKit đích. Console của WebView cần cho thấy tài sản nhúng, WebSocket, thoại và IPC kiểm tra/tải/cài đều hoạt động. Thử vào BANG!, phát âm thanh và kích hoạt FX dùng Pixi. Build cấp quyền kết nối theo origin game và LiveKit đã cấu hình. [CSP của Tauri](https://v2.tauri.app/security/csp/)

## Nghiệm thu A → B

1. Dùng feed và cặp khóa thử nghiệm để build A và B từ checkout sạch. Đặt phiên bản B lớn hơn A trong `apps/web/src-tauri/tauri.conf.json`. Trên feed thử, đăng manifest trỏ đến URL HTTPS của bộ cài B và lấy trường `signature` từ file `.sig` cùng gói. Dùng khóa `windows-x86_64` cho NSIS và `linux-x86_64` cho AppImage. Khi thử cùng phiên bản, cho feed trả phiên bản A rồi mở lại A để xác nhận app không hiện lời mời cập nhật. [Định dạng feed Tauri](https://v2.tauri.app/plugin/updater/#static-json-file)
2. Trên Windows x64 sạch với WebView2 Evergreen, thử thêm máy dùng GPU tích hợp. Mở A và bản web bằng hai phiên độc lập. Thử tạo/vào lại phòng, mở link mời HTTPS đúng mã, BANG! 3D và 2D khi thiếu WebGL2. Kiểm tra cấp/từ chối mic, âm thanh hai chiều, bật/tắt mic, giữ để nói, nhả phím và mất focus.
3. Đăng B lên feed thử. Từ sảnh và phòng chờ, xác nhận app chỉ cài khi bấm nút. Dùng host ở client khác thử cả hai thứ tự. Nếu server mở ván trước khi xác nhận cập nhật, desktop giữ B để cài sau. Nếu server xác nhận cập nhật trước, host vẫn mở ván khi đủ người. Trong lúc trình cài chạy, thử mở một phiên desktop khác dùng cùng dữ liệu. Mở lại bản A chỉ vào được dưới vai khán giả. B đọc phiên bản native để kết thúc bàn giao, sau đó dùng lại token cũ với vai khán giả nếu ván đã bắt đầu, hoặc khôi phục ghế nếu phòng vẫn chờ và còn chỗ. Thử mất mạng trước và sau xác nhận, lỗi cài/khởi động lại, chữ ký sai và `unsupported_version` ở tạo/vào/vào lại phòng.
4. Chạy cùng ma trận trên AppImage ở distro mục tiêu, gồm âm thanh hai chiều qua WebKitGTK/GStreamer. Sau khi đạt, thêm NSIS và AppImage cùng phiên bản vào một release và kiểm tra manifest có đủ cả hai trước khi công bố.

## GitHub Releases và bộ cài cứu hộ

1. Bảo vệ nhánh phát hành `main` bằng review. Bật ruleset cho tag `desktop-v*` và giới hạn quyền tạo tag cho người phụ trách phát hành. Dùng ruleset riêng chặn cập nhật và xóa các tag này, kể cả với người có quyền tạo tag. [GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
2. Tạo GitHub Environment `desktop-stable` trước khi cấp khóa. Chọn **Selected branches and tags**, chỉ cho tag `desktop-v*`. Cấu hình **Required reviewers** là người phụ trách có quyền xác minh bản phát hành, bật **Prevent self-review** và tắt quyền admin bỏ qua bảo vệ. Sau khi các bảo vệ có hiệu lực, cấp `DESKTOP_*` và lưu hai secret `TAURI_SIGNING_*` trong environment này. Nếu gói GitHub chưa hỗ trợ các bảo vệ cần thiết, để khóa ký ngoài Actions. [GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
3. Sau khi nghiệm thu, người phụ trách tạo tag `desktop-vX.Y.Z` khớp phiên bản Tauri từ commit đã review trên `main`. Trước khi duyệt job ký, reviewer đối chiếu SHA của run với commit đã duyệt, xác nhận commit thuộc `origin/main` và xem workflow ở chính SHA đó. Sau khi được duyệt, workflow kiểm tra chữ ký và phiên bản gói NSIS rồi tạo nháp có bộ cài, `.sig` và `latest.json`.
4. Chủ dự án kiểm tra release nháp rồi công bố thủ công. Feed ổn định có thể dùng đường dẫn `releases/latest/download/latest.json` khi bản release mới nhất luôn là desktop. Nếu repository có các loại release khác, phục vụ `latest.json` qua URL HTTPS ổn định riêng sau khi gói theo tag đã tải được công khai.
5. Khi nâng giao thức, chuẩn bị gói desktop trước. Chờ các ván đang chơi kết thúc, triển khai web/server và công bố feed mới trong cùng cửa sổ bảo trì. Dùng app cũ kiểm tra `unsupported_version`, cập nhật rồi vào lại phòng. Xác nhận bàn giao cho phiên phòng yêu cầu server hỗ trợ từ v15. Với server cũ chưa hỗ trợ handshake, dùng bộ cài cứu hộ khi app còn phiên phòng đã lưu. Kiểm tra cả manifest lẫn URL gói theo tag từ bên ngoài CI.
6. Giữ một đường tải bộ cài đã ký để dùng khi app không mở được. Nếu B lỗi, phát hành C có phiên bản cao hơn B, dùng mã ổn định và cùng giao thức với server. Thử cài đè C từ bộ cài, mở app và kiểm tra phiên còn giữ. Chữ ký updater xác minh gói cập nhật trong app. Khi phát hành rộng, quyết định và kiểm tra riêng chứng thư ký bộ cài Windows vì SmartScreen hoặc Smart App Control có thể cảnh báo hay chặn file. [Ký mã Windows](https://v2.tauri.app/distribute/sign/windows/)

Nếu hủy NSIS sau khi app đã thoát, bản A mở lại vẫn giữ bàn giao vì chưa có xác nhận hủy từ app. Sau khi xác nhận trình cài đã dừng, dùng bộ cài cứu hộ của B hoặc bản mới hơn. Kiểm tra B/C mở đúng phiên bản và gửi xác nhận cho phòng còn tồn tại.
