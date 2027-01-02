import React from 'react';
import { BookOpen, Download, Printer } from 'lucide-react';
import {
  PRINT_STATION_DOWNLOAD_FILENAME,
  PRINT_STATION_DOWNLOAD_SIZE_LABEL,
  PRINT_STATION_DOWNLOAD_URL,
  PRINT_STATION_GUIDE_PATH,
  PRINT_STATION_VERSION,
} from '../src/config/printStation';

interface PrintStationDownloadCardProps {
  onOpenPairing?: () => void;
  id?: string;
}

const PrintStationDownloadCard: React.FC<PrintStationDownloadCardProps> = ({ onOpenPairing, id }) => {
  return (
    <section id={id} className="bg-white p-5 sm:p-6 rounded-xl border-2 border-slate-300">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex-shrink-0 p-2 bg-green-700/10 text-green-800 rounded-lg">
            <Printer size={22} />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-black">Print Station</h3>
            <p className="text-sm sm:text-base text-slate-600 mt-1">
              Print guest photos instantly to a DNP printer with our free Windows app.
            </p>
            <p className="text-xs text-slate-500 mt-2">
              Version {PRINT_STATION_VERSION} · {PRINT_STATION_DOWNLOAD_SIZE_LABEL} · Windows 10 or 11
            </p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center flex-shrink-0">
          <a
            href={PRINT_STATION_DOWNLOAD_URL}
            download={PRINT_STATION_DOWNLOAD_FILENAME}
            className="inline-flex items-center justify-center gap-2 bg-green-700 hover:bg-green-800 text-white px-4 py-2.5 rounded-md font-medium text-sm"
          >
            <Download size={16} />
            Download for Windows
          </a>
          <a
            href={PRINT_STATION_GUIDE_PATH}
            className="inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 border-2 border-slate-300 text-slate-900 px-4 py-2.5 rounded-md font-medium text-sm"
          >
            <BookOpen size={16} />
            Setup guide
          </a>
        </div>
      </div>
      {onOpenPairing && (
        <p className="text-sm text-slate-600 mt-4">
          After install, pair the PC from{' '}
          <button
            type="button"
            onClick={onOpenPairing}
            className="text-green-800 font-medium hover:underline"
          >
            Print Stations
          </button>
          {' '}with a pairing code.
        </p>
      )}
    </section>
  );
};

export default PrintStationDownloadCard;
