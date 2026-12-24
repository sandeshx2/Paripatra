import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import type { PdfAttachment } from '../types';
import { officialPdfUrl } from '../utils';
import viewerStyles from './PdfViewer.css?inline';

interface Props {
  file: PdfAttachment;
  onClose: () => void;
}

export default function PdfViewer({ file, onClose }: Props): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [canDisplay, setCanDisplay] = useState(navigator.pdfViewerEnabled === true);
  const url = '/api/pdf?file=' + encodeURIComponent(file.path);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  // A browser can show an error inside its PDF frame without firing onError.
  // Keep the original file accessible independently of the embedded reader.
  const directLink = (
    <a className="pdf-direct" href={officialPdfUrl(file)} target="_blank" rel="noreferrer">
      Open original PDF ↗
    </a>
  );

  return createPortal(
    <dialog className="pdf-reader" ref={dialog} aria-label="PDF viewer"
      onCancel={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
      {/* Scope the scroll lock and reader styles to the lifetime of this dialog. */}
      <style>{viewerStyles}</style>
      <header>
        <strong title={file.name}>{file.name}</strong>
        {canDisplay && directLink}
        <a href={url} download={file.name} aria-label="Download PDF" title="Download PDF"><Download /></a>
        <button onClick={onClose} aria-label="Close PDF" autoFocus><X /></button>
      </header>
      {canDisplay ? (
        <iframe title={file.name} src={url + '&inline'} onError={() => setCanDisplay(false)} />
      ) : (
        <p>This PDF couldn’t be displayed here.<br />{directLink}</p>
      )}
    </dialog>, document.body,
  );
}
