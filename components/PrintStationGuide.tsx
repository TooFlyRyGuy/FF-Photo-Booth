import React, { useEffect } from 'react';
import { Check, Download, Printer } from 'lucide-react';
import {
  PRINT_STATION_DOWNLOAD_FILENAME,
  PRINT_STATION_DOWNLOAD_SIZE_LABEL,
  PRINT_STATION_DOWNLOAD_URL,
  PRINT_STATION_PAIRING_PATH,
  PRINT_STATION_VERSION,
} from '../src/config/printStation';

const DownloadButton: React.FC<{ className?: string }> = ({ className = '' }) => (
  <a
    href={PRINT_STATION_DOWNLOAD_URL}
    download={PRINT_STATION_DOWNLOAD_FILENAME}
    className={`inline-flex items-center justify-center gap-2 bg-green-700 hover:bg-green-800 text-white px-5 py-3 rounded-md font-medium text-sm sm:text-base ${className}`}
  >
    <Download size={18} />
    Download for Windows
  </a>
);

const StepList: React.FC<{ items: React.ReactNode[] }> = ({ items }) => (
  <ol className="list-decimal pl-5 space-y-2 text-slate-700">
    {items.map((item, index) => (
      <li key={index} className="leading-relaxed">{item}</li>
    ))}
  </ol>
);

const PrintStationGuide: React.FC = () => {
  useEffect(() => {
    document.title = 'FF Print Station Setup Guide — Fun Frame Photo';
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 text-slate-900">
      <nav className="flex justify-between items-center px-4 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-4xl mx-auto">
        <a href="/" className="flex items-center">
          <img src="/smaller700x200_logo.png" alt="Fun Frame Photo" className="h-10 sm:h-12" />
        </a>
        <a href="/" className="text-slate-700 hover:text-slate-900 text-sm font-medium">
          Back to AI Booth
        </a>
      </nav>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 space-y-6">
        <header className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-green-700/10 border border-green-700/30 text-green-800 text-xs sm:text-sm font-medium">
            <Printer size={14} />
            App version {PRINT_STATION_VERSION}
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-black">FF Print Station setup guide</h1>
          <p className="text-slate-600 leading-relaxed">
            FF Print Station is a small Windows app that sits in the system tray and prints AI Booth photos
            to a DNP dye-sub printer over USB. Guests tap Print on the iPad, and the photo comes out of the
            printer connected to this PC.
          </p>
          <div id="download" className="flex flex-col sm:flex-row sm:items-center gap-3">
            <DownloadButton />
            <p className="text-sm text-slate-500">
              {PRINT_STATION_DOWNLOAD_FILENAME} · version {PRINT_STATION_VERSION} · {PRINT_STATION_DOWNLOAD_SIZE_LABEL}
            </p>
          </div>
        </header>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">What you need</h2>
          <ul className="list-disc pl-5 space-y-2 text-slate-700">
            <li>Windows 10 or 11 PC with an administrator login for the install</li>
            <li>A DNP printer (DS-RX1HS, DS620A, or DS40) plus USB cable and media</li>
            <li>Internet on the PC</li>
            <li>A login to the AI Booth admin, to get a pairing code</li>
          </ul>
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 1. Install the DNP printer driver</h2>
          <StepList
            items={[
              'Download the driver from DNP Imagingcomm for your exact model.',
              'Install it, plug the printer in with USB, and turn it on.',
              'Open Settings > Bluetooth & devices > Printers & scanners and confirm the DNP printer is listed.',
              'Print a Windows test page. It should come out of the DNP printer.',
            ]}
          />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 2. Set up 2x6 strips</h2>
          <p className="text-slate-600">Only if you print strips.</p>
          <StepList
            items={[
              'Open Printers & scanners > DNP printer > Printing preferences > Advanced.',
              'On 6x4 / PR (4x6) paper, set "2inch cut" to Enable.',
              'Leave glossy/matte at the printer default.',
            ]}
          />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 3. Keep the PC awake</h2>
          <StepList
            items={[
              <>
                Open PowerShell as administrator and run:
                <pre className="mt-2 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs sm:text-sm overflow-x-auto text-slate-800">
{`powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change monitor-timeout-ac 15`}
                </pre>
              </>,
              'Open Device Manager > Universal Serial Bus controllers. For each "USB Root Hub", open Properties > Power Management and uncheck "Allow the computer to turn off this device to save power."',
            ]}
          />
          <p className="text-sm text-slate-600">A sleeping USB port looks like an unplugged printer.</p>
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 4. Install FF Print Station</h2>
          <StepList
            items={[
              <>
                Use the <a href="#download" className="text-green-800 font-medium hover:underline">Download for Windows</a> button
                at the top of this page (version {PRINT_STATION_VERSION}).
              </>,
              'Double-click the installer and approve the admin prompt. If SmartScreen appears, choose "More info" > "Run anyway."',
              'The app installs for all users into Program Files\\FF Print Station and starts automatically.',
              'To update later, run the newer installer. It upgrades in place and keeps pairing and settings.',
            ]}
          />
          <DownloadButton />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 5. First launch</h2>
          <StepList
            items={[
              'The window opens. Nothing to type for the server connection; it is built in.',
              'If a DNP printer is installed, Print mode is "Windows printer" with the DNP selected. Otherwise it starts in "Dry run" (saves PDFs).',
              'Click Save.',
            ]}
          />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 6. Pair this PC</h2>
          <StepList
            items={[
              <>
                On another device, sign in to AI Booth admin. Open{' '}
                <a href={PRINT_STATION_PAIRING_PATH} className="text-green-800 font-medium hover:underline">
                  Print Stations
                </a>
                {' '}in the sidebar.
              </>,
              <>
                In the <strong>New pairing code</strong> section, enter a station name and click{' '}
                <strong>Generate pairing code</strong>. The code looks like ABCD-EFGH and is good for 30 minutes.
              </>,
              'On the PC, type the code and click "Pair this PC."',
              'Pair once per PC. It stays paired across Windows users.',
            ]}
          />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 7. Choose the event</h2>
          <p className="text-slate-700 leading-relaxed">
            Pick today&apos;s event in the dropdown. The station prints only that event&apos;s photos.
            Change it when you move events. The tray tooltip shows the selected event.
          </p>
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Step 8. Test print</h2>
          <StepList
            items={[
              'Set Print mode to "Windows printer" with the DNP selected.',
              'Click "Print test page."',
              'If the print is off-center or the wrong size, adjust Calibration for that printer and paper, then retest.',
              'Take a booth photo and tap Print to confirm the loop.',
              'Close the window. The app keeps running in the tray.',
            ]}
          />
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-3">
          <h2 className="text-xl font-bold text-black">Day-of checklist</h2>
          <ul className="space-y-2">
            {[
              'Printer on, media loaded, USB connected',
              'PC plugged in and not sleeping',
              'Tray icon present',
              'Correct event selected',
              'One test print done',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2 text-slate-700">
                <Check size={18} className="text-green-800 flex-shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-white p-5 sm:p-8 rounded-xl border-2 border-slate-300 space-y-4">
          <h2 className="text-xl font-bold text-black">Troubleshooting</h2>
          <dl className="space-y-4">
            <div>
              <dt className="font-semibold text-black">Nothing prints</dt>
              <dd className="text-slate-700 mt-1">
                Check that the event dropdown matches the booth event, and that Print mode is "Windows printer"
                rather than "Dry run". Re-plug USB in the same port or swap the cable. Check media, ribbon, and the error light.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-black">Printer offline or unplugged</dt>
              <dd className="text-slate-700 mt-1">The PC or USB port slept. Redo Step 3.</dd>
            </div>
            <div>
              <dt className="font-semibold text-black">Prints slowly</dt>
              <dd className="text-slate-700 mt-1">The USB cable may be loose or worn.</dd>
            </div>
            <div>
              <dt className="font-semibold text-black">Wrong size or position</dt>
              <dd className="text-slate-700 mt-1">
                Print a test page and adjust Calibration. For strips, confirm 2inch cut is enabled.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-black">New PC</dt>
              <dd className="text-slate-700 mt-1">Install the app and pair with a new code.</dd>
            </div>
            <div>
              <dt className="font-semibold text-black">Logs for support</dt>
              <dd className="text-slate-700 mt-1 font-mono text-sm">C:\ProgramData\FunFrame\PrintStation\logs\</dd>
            </div>
          </dl>
        </section>

        <div className="bg-white p-5 sm:p-6 rounded-xl border-2 border-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="font-semibold text-black">Ready to install?</p>
            <p className="text-sm text-slate-600">Download FF Print Station {PRINT_STATION_VERSION} for Windows.</p>
          </div>
          <DownloadButton />
        </div>
      </main>
    </div>
  );
};

export default PrintStationGuide;
