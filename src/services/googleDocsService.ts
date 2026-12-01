import { Language } from '../locales';
import { Order } from '../types';
import { FactoryLedgerRow, OrderSizeMatrix } from '../lib/ordersSizeStore';
import {
  DriveDocSummary,
  GoogleDocDetail,
  WorkspaceApiError,
  appendTextToGoogleDoc,
  batchUpdateGoogleDoc,
  createGoogleDoc,
  extractDocPlainText,
  getGoogleDoc,
  listGoogleDocs,
  replaceGoogleDocContent,
  trashGoogleDoc,
} from '../lib/workspaceApis';
import {
  OrderProductionReportModel,
  OrderVariantReportRow,
  ReportOrderChoice,
  SizeMatrixReportBlock,
  SizeMatrixStageRow,
  buildFormalReportConfirmationPreview,
  buildOrderProductionReportModel,
  createFormalOrderProductionGoogleDoc,
  getReportOrderChoices,
} from '../lib/orderDocReport';

export type {
  DriveDocSummary,
  GoogleDocDetail,
  OrderProductionReportModel,
  OrderVariantReportRow,
  ReportOrderChoice,
  SizeMatrixReportBlock,
  SizeMatrixStageRow,
};

export {
  WorkspaceApiError,
  listGoogleDocs,
  getGoogleDoc,
  createGoogleDoc,
  batchUpdateGoogleDoc,
  appendTextToGoogleDoc,
  replaceGoogleDocContent,
  trashGoogleDoc,
  extractDocPlainText,
  getReportOrderChoices,
  buildOrderProductionReportModel,
  buildFormalReportConfirmationPreview,
  createFormalOrderProductionGoogleDoc,
};

export interface OrderProductionReportRequest {
  orderNoOrId: string;
  orders: Order[];
  ledgerRows: FactoryLedgerRow[];
  sizeMatrices: Record<string, OrderSizeMatrix>;
  lang: Language;
  customTitle?: string;
}

export interface GeneratedOrderDocResult {
  document: GoogleDocDetail;
  summary: DriveDocSummary;
  docUrl: string;
  model: OrderProductionReportModel;
}

export function getGoogleDocWebUrl(documentId: string): string {
  return `https://docs.google.com/document/d/${encodeURIComponent(documentId)}/edit`;
}

export function previewOrderProductionReport(
  params: OrderProductionReportRequest
): OrderProductionReportModel | null {
  const base = buildOrderProductionReportModel(
    params.orderNoOrId,
    params.orders,
    params.ledgerRows,
    params.sizeMatrices,
    params.lang
  );
  if (!base) return null;
  if (params.customTitle && params.customTitle.trim()) {
    return {
      ...base,
      documentTitle: params.customTitle.trim(),
    };
  }
  return base;
}

export async function generateProductionReportFromOrder(
  accessToken: string,
  input:
    | ({ model: OrderProductionReportModel; lang: Language })
    | OrderProductionReportRequest
): Promise<GeneratedOrderDocResult> {
  if (!accessToken || !accessToken.trim()) {
    throw new WorkspaceApiError(
      'Google Workspace access token is required.',
      401,
      'UNAUTHENTICATED'
    );
  }

  const model =
    'model' in input
      ? input.model
      : previewOrderProductionReport(input);

  if (!model) {
    throw new WorkspaceApiError(
      `Order not found for production report: ${
        'orderNoOrId' in input ? input.orderNoOrId : ''
      }`,
      404,
      'NOT_FOUND'
    );
  }

  const { document, docUrl } = await createFormalOrderProductionGoogleDoc(
    accessToken,
    model,
    input.lang
  );

  const summary: DriveDocSummary = {
    id: document.documentId,
    name: document.title,
    webViewLink: docUrl || getGoogleDocWebUrl(document.documentId),
  };

  return {
    document,
    summary,
    docUrl: summary.webViewLink!,
    model,
  };
}

export const googleDocsService = {
  listDocuments: listGoogleDocs,
  getDocument: getGoogleDoc,
  createDocument: createGoogleDoc,
  batchUpdate: batchUpdateGoogleDoc,
  appendText: appendTextToGoogleDoc,
  replaceContent: replaceGoogleDocContent,
  trashDocument: trashGoogleDoc,
  extractPlainText: extractDocPlainText,
  getDocUrl: getGoogleDocWebUrl,
  getSelectableOrders: getReportOrderChoices,
  previewOrderReport: previewOrderProductionReport,
  buildConfirmationPreview: buildFormalReportConfirmationPreview,
  generateProductionReportFromOrder,
};

export default googleDocsService;
