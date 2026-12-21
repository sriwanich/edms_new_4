import { ChangelogEntry } from '../types.ts';

/**
 * Built-in Application Release Versions (Schedule2570 / Node.js Enterprise Suite).
 * Continues chronologically after legacy v1.0.5-101068b (2026-04-24) using the exact
 * original version format: <major>.<minor>.<patch>-<DDMMYY_BE>.
 * Merged automatically without duplicating versions already stored in MySQL.
 */
export function formatThaiBuildTag(ymd: string): string {
  const parts = String(ymd || '').trim().split('-');
  if (parts.length !== 3) return '';
  const yearCE = parseInt(parts[0], 10);
  const month = parts[1].padStart(2, '0');
  const day = parts[2].slice(0, 2).padStart(2, '0');
  if (isNaN(yearCE)) return '';
  const yearBE2 = String((yearCE + 543) % 100).padStart(2, '0');
  return `${day}${month}${yearBE2}`;
}

export const APP_VERSION_RELEASES: ReadonlyArray<Omit<ChangelogEntry, 'id'>> = [
  {
    version: '1.5.0-150669',
    release_date: '2026-06-15',
    change_type: 'fixed',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-06-15 10:00:00',
    source: 'app',
    changes:
      '<p>ปรับปรุงความถูกต้องของปฏิทินและประวัติการนัดหมายย้อนหลัง</p>' +
      '<ul>' +
      '<li>แก้ไขการแสดงผลปีพุทธศักราช (พ.ศ.) ในหน้ารายงานและตัวกรองค้นหาประวัติการนัดหมายย้อนหลัง</li>' +
      '<li>ปรับปรุงการจัดเรียงวันที่และช่วงเวลาให้อยู่ในเขตเวลา Asia/Bangkok อย่างแม่นยำ</li>' +
      '</ul>',
  },
  {
    version: '2.0.0-010969',
    release_date: '2026-09-01',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-09-01 09:00:00',
    source: 'app',
    changes:
      '<p>เปิดตัวหน้าจอบอร์ดประชาสัมพันธ์อัจฉริยะสำหรับแสดงผลภายในสำนักงาน</p>' +
      '<ul>' +
      '<li>เพิ่มหน้าจอบอร์ดประชาสัมพันธ์ (<code>/shows</code>) สำหรับจอทีวีสำนักงาน</li>' +
      '<li>รองรับตัวนับเวลาถอยหลัง (Countdown) และการแบ่งสถานะงานอัตโนมัติ (กำลังดำเนินการ / รอดำเนินการ / เสร็จสิ้น)</li>' +
      '<li>เพิ่มมุมมองการ์ดกิจกรรม (<code>/cards</code>) และระบบอัปเดตสถานะอัตโนมัติแบบเรียลไทม์</li>' +
      '</ul>',
  },
  {
    version: '2.2.0-051069',
    release_date: '2026-10-05',
    change_type: 'security',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-10-05 14:30:00',
    source: 'app',
    changes:
      '<p>ยกระดับความปลอดภัยระบบยืนยันตัวตนและการควบคุมสิทธิ์การเข้าถึง</p>' +
      '<ul>' +
      '<li>เสริมความปลอดภัยระบบยืนยันตัวตนด้วย Session &amp; Remember Me Token เข้ารหัส bcrypt</li>' +
      '<li>เพิ่มการตรวจสอบ Origin / CSRF Protection สำหรับคำขอแก้ไขข้อมูลทั้งหมด</li>' +
      '<li>รองรับการจัดการสิทธิ์ผู้ใช้งานตามบทบาท (Admin / Editor / User) และระบบกู้คืนรหัสผ่าน</li>' +
      '</ul>',
  },
  {
    version: '2.5.0-251069',
    release_date: '2026-10-25',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-10-25 11:15:00',
    source: 'app',
    changes:
      '<p><img src="/assets/aistudio/Screenshot_2026-11-30_105252_aeaa8dfc.png" alt="ปุ่มแจ้งเตือนการลาและไปราชการแบบลอย (Floating Leave Alert)"></p>' +
      '<p>เพิ่มระบบแจ้งเตือนสถานะเจ้าหน้าที่และเครื่องมือเชื่อมต่อปฏิทินมาตรฐานสากล</p>' +
      '<ul>' +
      '<li>เพิ่มระบบแจ้งเตือนการลา/ไปราชการของเจ้าหน้าที่แบบลอย (Floating Leave Alert) พร้อมตัวนับจำนวนผู้ลา/ไปราชการแบบเรียลไทม์</li>' +
      '<li>รองรับการส่งออกข้อมูลปฏิทินมาตรฐาน iCalendar (<code>.ics</code>) เพื่อเพิ่มลงในปฏิทินส่วนตัว</li>' +
      '<li>เพิ่มระบบแจ้งเตือนกิจกรรมล่วงหน้าผ่านเบราว์เซอร์ (Web Push Notification)</li>' +
      '</ul>',
  },
  {
    version: '3.0.0-101169',
    release_date: '2026-11-10',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-11-10 09:30:00',
    source: 'app',
    changes:
      '<p>ยกระดับสถาปัตยกรรมระบบเป็น Node.js + Express + TypeScript พร้อมดีไซน์องค์กรโฉมใหม่</p>' +
      '<ul>' +
      '<li>ปรับโฉมดีไซน์ <strong>Navy &amp; Gold Enterprise UI</strong> ใหม่ทั้งระบบ รองรับโหมดมืด/สว่าง/อัตโนมัติ (ThemeManager)</li>' +
      '<li>ปรับปรุงหน้าแสดงผลตารางงาน Desktop &amp; Mobile ให้รองรับการใช้งานทุกขนาดหน้าจอ</li>' +
      '<li>เพิ่มปฏิทินรายเดือนพร้อมวันหยุดราชการไทย (2569–2570) และระบบตรวจสอบเวลาชนกันอัตโนมัติ</li>' +
      '<li>เพิ่ม Dashboard สถิติรายเดือนแบบเรียลไทม์และกราฟวิเคราะห์ภารกิจแยกตามฝ่าย</li>' +
      '</ul>',
  },
  {
    version: '3.1.0-181169',
    release_date: '2026-11-18',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-11-18 15:20:00',
    source: 'app',
    changes:
      '<p><img src="/assets/aistudio/S__55099402_0a68bb2d.jpg" alt="ตัวอย่างข้อความ LINE Flex Message ตารางนัดหมายงาน"></p>' +
      '<p>เชื่อมต่อระบบแจ้งเตือน LINE Official Account และ Google Calendar แบบครบวงจร</p>' +
      '<ul>' +
      '<li>เพิ่มหน้าจัดการการเชื่อมต่อ <strong>LINE &amp; Google Calendar</strong> (<code>/integrations</code>)</li>' +
      '<li>เพิ่มเครื่องมือออกแบบ <strong>LINE Flex Message Configurator</strong> ปรับแต่งสี ข้อความ ปุ่มลิงก์ และดูตัวอย่างสดก่อนส่ง</li>' +
      '<li>รองรับการซิงค์นัดหมายเข้า Google Calendar อัตโนมัติ และ Live Calendar Feed (<code>/api/calendar-feed.ics</code>)</li>' +
      '<li>แจ้งเตือนผ่าน LINE OA อัตโนมัติเมื่อมีการสร้าง เลื่อน หรือยกเลิกนัดหมาย</li>' +
      '</ul>',
  },
  {
    version: '3.2.0-241169',
    release_date: '2026-11-24',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-11-24 16:40:00',
    source: 'app',
    changes:
      '<p>ปรับโครงสร้างระบบข้อมูลบุคลากร สถานะปฏิบัติราชการ และรายงานทางการ</p>' +
      '<ul>' +
      '<li>แยกฐานข้อมูลทะเบียนบุคลากร (<code>/persons</code>) ออกจากสถานะการลา/ไปราชการ (<code>/duty-status</code>) อย่างชัดเจน</li>' +
      '<li>รองรับการบันทึกไปราชการแบบเลือกบุคลากรหลายคนพร้อมกันในภารกิจเดียว (<code>official_travels</code>)</li>' +
      '<li>เพิ่มระบบปรับสถานะกลับเป็น "ปฏิบัติราชการปกติ" อัตโนมัติเมื่อครบกำหนดวันเวลาสิ้นสุด</li>' +
      '<li>ปรับปรุงหน้าสร้างรายงานทางการ A4 (<code>/report</code>) พร้อมรองรับการส่งออก CSV (UTF-8 BOM) สำหรับ Excel</li>' +
      '</ul>',
  },
  {
    version: '3.3.0-281169',
    release_date: '2026-11-28',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-11-28 17:10:00',
    source: 'app',
    changes:
      '<p><img src="/assets/aistudio/Screenshot_2026-11-30_094857_908c1c5c.png" alt="ระบบคิวตั้งเวลาทำงานอัตโนมัติ (Daemon Engine)"><img src="/assets/aistudio/Screenshot_2026-11-30_094911_c2d82c63.png" alt="หน้าต่างเพิ่มคิวตั้งเวลาทำงานอัตโนมัติ"></p>' +
      '<p>เพิ่มระบบประมวลผลพื้นหลัง 24 ชั่วโมง และการซิงค์ฐานข้อมูล MySQL แบบ Read-Write</p>' +
      '<ul>' +
      '<li>เพิ่มระบบตั้งเวลาส่งสรุปวาระงาน LINE OA อัตโนมัติ 24 ชั่วโมง (Multi-Queue Daemon Engine) แยกรอบเวลา วันทำการ/วันหยุด และเป้าหมายกลุ่มได้อย่างอิสระ</li>' +
      '<li>รองรับการเชื่อมต่อและซิงค์ข้อมูล MySQL Read-Write แบบเรียลไทม์ พร้อมตัวช่วยอัปเกรดโครงสร้างตาราง (Schema Migration)</li>' +
      '<li>เพิ่มหน้าบันทึกประวัติการใช้งานระบบ (Audit Trail <code>/audit</code>) และการสำรองข้อมูลทั้งระบบเป็นไฟล์ JSON</li>' +
      '</ul>',
  },
  {
    version: '3.4.0-301169',
    release_date: '2026-11-30',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-11-30 10:00:00',
    source: 'app',
    changes:
      '<p>ปรับโฉมหน้าบันทึกการเปลี่ยนแปลงระบบ (System Changelog) และระบบจัดการ Changelog ระดับมืออาชีพ</p>' +
      '<ul>' +
      '<li>ปรับปรุง Layout หน้า <strong>System Changelog</strong> (<code>/changelogs</code>) และหน้าจัดการ (<code>/add_changelog</code>) ให้ทันสมัย อ่านง่าย เป็นระเบียบ รองรับทั้งโหมดสว่างและโหมดมืด</li>' +
      '<li>รองรับการแสดงผลทั้งข้อความ Rich Text และ<strong>แกลเลอรีรูปภาพประกอบ</strong> พร้อมหน้าต่าง Lightbox ขยายดูภาพขนาดเต็ม</li>' +
      '<li>เพิ่มระบบอัปโหลดรูปภาพประกอบโดยตรงในตัวแก้ไข Changelog และดูตัวอย่างการ์ดก่อนบันทึก</li>' +
      '<li>ดึงประวัติ <strong>App Versions</strong> ทั้งหมดมาแสดงต่อจากประวัติเดิมในฐานข้อมูลอย่างสมบูรณ์โดยไม่ซ้ำซ้อน</li>' +
      '</ul>',
  },
  {
    version: '3.5.0-021269',
    release_date: '2026-12-02',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-02 18:00:00',
    source: 'app',
    changes:
      '<p>เพิ่มระบบตอบกลับอัตโนมัติ LINE OA Auto-Reply, ค้นหาเป้าหมายอัตโนมัติ และจัดการชุดเวรพิธีการ</p>' +
      '<ul>' +
      '<li>เพิ่มระบบ <strong>LINE OA Auto-Reply Webhook</strong> ปรับแต่งข้อความตอบกลับและ Quick Reply ได้จากหน้า <code>/integrations</code></li>' +
      '<li>เพิ่มระบบตรวจจับ <strong>Group ID / User ID อัตโนมัติ</strong> (Target Discovery) เมื่อบอทถูกเชิญเข้ากลุ่มหรือมีการโต้ตอบ</li>' +
      '<li>เพิ่มระบบบริหารจัดการ <strong>ชุดเวรพิธีการ</strong> (<code>/ceremonial-teams</code>) พร้อมการมอบหมายทีมงานในวาระงาน</li>' +
      '<li>รองรับการแปลงรูปภาพที่อัปโหลดเป็น <strong>WebP อัตโนมัติ</strong> และหน้าต่างขยายรูปโปรไฟล์ขนาดใหญ่ (Avatar Lightbox)</li>' +
      '</ul>',
  },
  {
    version: '3.6.0-041269',
    release_date: '2026-12-04',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-04 19:30:00',
    source: 'app',
    changes:
      '<p>เพิ่มศูนย์ตั้งค่าระบบแบบไดนามิก ยกระดับความปลอดภัยรหัสผ่าน และตัวช่วยอัปเกรดฐานข้อมูล MySQL</p>' +
      '<ul>' +
      '<li>เพิ่มหน้า <strong>ตั้งค่าระบบ</strong> (<code>/system-settings</code>) ปรับชื่อระบบ โลโก้ Favicon ข้อความท้ายเว็บ และการเชื่อมต่อ MySQL ผ่านหน้าเว็บได้ทันที</li>' +
      '<li>รองรับการอัปเกรดรหัสผ่านเป็น <strong>Argon2 / bcrypt</strong> อัตโนมัติ และระบบกู้คืนรหัสผ่านผ่าน <strong>OTP ทางอีเมล</strong></li>' +
      '<li>เพิ่มเครื่องมือ <strong>อัปเกรดโครงสร้างตาราง MySQL อัตโนมัติ</strong> พร้อมบันทึกประวัติกิจกรรมการซิงค์อย่างละเอียด</li>' +
      '</ul>',
  },
  {
    version: '3.7.0-051269',
    release_date: '2026-12-05',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-05 21:00:00',
    source: 'app',
    changes:
      '<p>เปิดตัวศูนย์สำรองและกู้คืนข้อมูลทั้งระบบ (Backup Center) และเครื่องมือจัดการไฟล์ซ้ำบนเซิร์ฟเวอร์</p>' +
      '<ul>' +
      '<li>เพิ่ม <strong>Backup Center</strong> (<code>/backup_center</code>) สำรองข้อมูลทั้งระบบเป็นไฟล์ <code>.tar.gz</code> ตั้งเวลาสำรองอัตโนมัติ และเชื่อมต่อ <strong>Google Drive Backup</strong></li>' +
      '<li>เพิ่มระบบ <strong>สแกนและจัดการไฟล์ซ้ำ / ไฟล์ที่ไม่ได้ใช้งาน</strong> (<code>/duplicate_files</code>) เพื่อประหยัดพื้นที่จัดเก็บ</li>' +
      '<li>ปรับปรุงตารางควบคุมสิทธิ์ตามบทบาท (<strong>Permissions Matrix</strong>) ให้กำหนดสิทธิ์เข้าถึงแต่ละโมดูลได้อย่างละเอียด</li>' +
      '</ul>',
  },
  {
    version: '3.8.0-061269',
    release_date: '2026-12-06',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-06 16:00:00',
    source: 'app',
    changes:
      '<p>ยกระดับศูนย์ติดตามผู้ใช้งานออนไลน์แบบเรียลไทม์ และปรับปรุงการแสดงผลเอกสารแนบบนมือถือ</p>' +
      '<ul>' +
      '<li>ปรับปรุงหน้า <strong>ผู้ใช้ออนไลน์ในระบบ</strong> (<code>/online-users</code>) ให้สตรีมความเคลื่อนไหวสดแบบ Event-Driven ผ่าน <code>fetch</code> SSE อัปเดตเฉพาะรายการที่มีการเปลี่ยนแปลงโดยไม่รีเฟรชหน้าจอ</li>' +
      '<li>แสดงสถานะ Active / พักหน้าจอ / สลับแท็บ เส้นทางกิจกรรมย้อนหลัง (Activity Trail) และรองรับการตัดเซสชันจากส่วนกลาง</li>' +
      '<li>ปรับปรุงการ์ดวาระงานบนมือถือ (<code>/mobile</code>) ให้แสดงไอคอนและชื่อเอกสารแนบแยกแต่ละไฟล์อย่างชัดเจน</li>' +
      '<li>ปรับปรุงระบบซิงค์ <strong>App Versions → MySQL</strong> ให้ตรวจสอบเลขเวอร์ชันในฐานข้อมูลก่อนบันทึกทุกครั้งเพื่อป้องกันข้อมูลซ้ำ</li>' +
      '</ul>',
  },
  {
    version: '3.9.0-091269',
    release_date: '2026-12-09',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-09 21:05:00',
    source: 'app',
    changes:
      '<p><img src="/images/manual/ch10_smartupdates.webp" alt="ศูนย์จัดการอัปเดตอัจฉริยะ Enterprise Smart Update Engine (/smart-updates)"></p>' +
      '<p>เปิดตัวระบบอัปเดตระบบอัจฉริยะแบบไร้ช่วงเวลาหยุดทำงาน (Enterprise Smart Update Engine)</p>' +
      '<ul>' +
      '<li>เพิ่มหน้า <strong>Smart Update Engine</strong> (<code>/smart-updates</code>) แยกประเภทไฟล์อัตโนมัติ (Category A–F) โหลดหน้าเว็บใหม่โดยไม่ต้องรีสตาร์ท Node.js</li>' +
      '<li>รองรับ <strong>Runtime Plugins</strong> (<code>.mjs</code>) พร้อมระบบตรวจสอบสุขภาพ (<code>healthCheck()</code> Gate) และสลับการทำงานแบบ Zero-Downtime</li>' +
      '<li>เพิ่มสถาปัตยกรรม <strong>Blue-Green Worker A/B</strong> พร้อม Readiness Probe 4 ขั้นตอน รองรับทั้งโหมด Cluster และ Plesk Phusion Passenger</li>' +
      '<li>เพิ่มเครื่องมือแก้ไขและอัปโหลดไฟล์ใน Workspace พร้อมสำรองข้อมูลอัตโนมัติก่อนบันทึกทุกครั้ง</li>' +
      '</ul>',
  },
  {
    version: '3.10.0-101269',
    release_date: '2026-12-10',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-10 18:20:00',
    source: 'app',
    changes:
      '<p>เพิ่มระบบเอกสารทางกฎหมาย (PDPA &amp; ข้อกำหนดการใช้งาน) และสถาปัตยกรรม Multi-Layer Cache</p>' +
      '<ul>' +
      '<li>เพิ่มหน้า <strong>นโยบายคุ้มครองข้อมูลส่วนบุคคล</strong> (<code>/privacy</code>) และ <strong>ข้อกำหนดการใช้งาน</strong> (<code>/terms</code>) พร้อมตัวแก้ไขเนื้อหาในหน้าตั้งค่าระบบและตาราง <code>legal_documents</code> ใน MySQL</li>' +
      '<li>ติดตั้งระบบ <strong>Enterprise Multi-Layer Cache</strong> (<code>src/cache/</code>) แบบ Bounded LRU + Single-Flight Stampede Protection ลดภาระการดึงข้อมูลซ้ำ</li>' +
      '<li>แยกตัวนับ <code>contentVersion</code> เพื่อไม่ให้ Heartbeat หรือเซสชันทำลายแคชข้อมูลวาระงาน และปรับจังหวะ Full Reconcile ของ Google Calendar / MySQL Checksum ให้ประหยัดทรัพยากร</li>' +
      '<li>รองรับการเชื่อมต่อ <strong>Redis Adapter</strong> (<code>REDIS_URL</code>) พร้อมคู่มือปรับแต่ง Cache สำหรับ Nginx และ Cloudflare</li>' +
      '</ul>',
  },
  {
    version: '3.10.1-121269',
    release_date: '2026-12-12',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-12 16:30:00',
    source: 'app',
    changes:
      '<p>ปรับปรุงความเสถียรของระบบซิงค์ GitHub Repository และ Smart Update Differential Checksum</p>' +
      '<ul>' +
      '<li>ปรับปรุงระบบตรวจสอบไฟล์เปลี่ยนแปลงแบบ Differential SHA256 พร้อมเก็บรักษา Overlay Release ย้อนหลังเพื่อป้องกันหน้าขาวระหว่างอัปเดต</li>' +
      '<li>เพิ่มระบบยกเลิกการเชื่อมต่อ GitHub Repository และล้าง Personal Access Token ออกจากฐานข้อมูล MySQL อย่างปลอดภัย</li>' +
      '<li>เพิ่มตัวแจ้งเตือนเวอร์ชันฝั่งผู้ใช้ (<code>smart-update-client.js</code>) ให้รีโหลดหน้าอัตโนมัติอย่างนุ่มนวลเมื่อมีอัปเดตใหม่</li>' +
      '</ul>',
  },
  {
    version: '3.11.0-131269',
    release_date: '2026-12-13',
    change_type: 'improved',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-13 10:30:00',
    source: 'app',
    changes:
      '<p><img src="/images/manual/ch01_login.webp" alt="หน้าเข้าสู่ระบบพร้อมปุ่มสลับธีมสว่าง มืด และอัตโนมัติ (/login)"></p>' +
      '<p>ยกระดับระบบจัดการธีม (ThemeManager) รองรับโหมดอัตโนมัติ (Auto Mode) และปรับปรุงหน้าเข้าสู่ระบบ</p>' +
      '<ul>' +
      '<li>เพิ่มโหมดธีม <strong>อัตโนมัติ (Auto)</strong> สลับระหว่างธีมสว่าง (06:00–18:00 น.) และธีมมืด (18:00–06:00 น.) ตามเวลาประเทศไทยอัตโนมัติ</li>' +
      '<li>ย้ายปุ่มสลับธีม <strong>สว่าง / มืด / อัตโนมัติ</strong> บนหน้า <code>/login</code> มาไว้ในกรอบการ์ดเข้าสู่ระบบให้กดใช้งานสะดวกบนทั้งมือถือและเดสก์ท็อป</li>' +
      '<li>รองรับการซิงค์การเปลี่ยนธีมข้ามทุกแท็บที่เปิดอยู่แบบเรียลไทม์ผ่าน <code>BroadcastChannel</code></li>' +
      '</ul>',
  },
  {
    version: '3.13.0-141269',
    release_date: '2026-12-14',
    change_type: 'added',
    author: 'นายณัฐพันธุ์ ศรีวนิช',
    created_at: '2026-12-14 17:30:00',
    source: 'app',
    changes:
      '<p>อัปเดตระบบศูนย์เชื่อมต่อภายนอก (Integrations), ระบบจัดการ Changelog และซิงค์ App Versions ลงฐานข้อมูล MySQL อัตโนมัติ</p>' +
      '<ul>' +
      '<li>เพิ่มการซิงค์ข้อมูล Changelog จาก <strong>App Versions</strong> ตรงสู่ตารางฐานข้อมูล MySQL แบบอัตโนมัติ โดยตรวจสอบเลขเวอร์ชันไม่ให้ซ้ำกับของเดิม</li>' +
      '<li>ปรับปรุง Layout หน้าจัดการระบบทุกหน้าให้มีความสอดคล้อง สวยงาม และเป็นระเบียบรองรับทั้งมือถือและเดสก์ท็อป</li>' +
      '<li>ยกระดับความปลอดภัยด้วยระบบ Fail2Ban แบนและปลดแบน IP อัตโนมัติตามจำนวนครั้งที่กำหนด</li>' +
      '</ul>',
  },
];

export function normalizeVersionKey(version: string): string {
  return String(version || '')
    .trim()
    .toLowerCase()
    .replace(/^v+/, '');
}

/**
 * Merges built-in App versions with existing database changelog entries without
 * duplicating any version already present or explicitly dismissed by an admin.
 */
export function mergeAppVersionsIntoChangelog(
  existing: ChangelogEntry[],
  dismissedVersions: string[] = []
): ChangelogEntry[] {
  const result: ChangelogEntry[] = existing.map((entry) => ({
    ...entry,
    source: entry.source || 'database',
  }));

  const seenKeys = new Set<string>();
  for (const item of result) {
    const key = normalizeVersionKey(item.version);
    if (key) seenKeys.add(key);
  }
  for (const dismissed of dismissedVersions) {
    const key = normalizeVersionKey(dismissed);
    if (key) seenKeys.add(key);
  }

  let nextVirtualId = result.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;

  for (const appRel of APP_VERSION_RELEASES) {
    const key = normalizeVersionKey(appRel.version);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    result.push({
      id: nextVirtualId++,
      ...appRel,
      source: 'app',
    });
  }

  return result;
}
