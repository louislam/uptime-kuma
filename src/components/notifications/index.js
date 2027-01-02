import Alerta from "./Alerta.vue";
import AlertNow from "./AlertNow.vue";
import AliyunSMS from "./AliyunSms.vue";
import Apprise from "./Apprise.vue";
import Bale from "./Bale.vue";
import Bark from "./Bark.vue";
import EchoNotify from "./EchoNotify.vue";
import BearSMS from "./BearSMS.vue";
import Bitrix24 from "./Bitrix24.vue";
import ClickUp from "./ClickUp.vue";
import Notifery from "./Notifery.vue";
import ClickSendSMS from "./ClickSendSMS.vue";
import CallMeBot from "./CallMeBot.vue";
import SMSC from "./SMSC.vue";
import DingDing from "./DingDing.vue";
import Discord from "./Discord.vue";
import Fluxer from "./Fluxer.vue";
import Elks from "./46elks.vue";
import EgoSMS from "./EgoSMS.vue";
import Feishu from "./Feishu.vue";
import FreeMobile from "./FreeMobile.vue";
import GoogleChat from "./GoogleChat.vue";
import GoogleSheets from "./GoogleSheets.vue";
import Gorush from "./Gorush.vue";
import Gotify from "./Gotify.vue";
import GrafanaOncall from "./GrafanaOncall.vue";
import GtxMessaging from "./GtxMessaging.vue";
import HomeAssistant from "./HomeAssistant.vue";
import Indigo from "./Indigo.vue";
import HeiiOnCall from "./HeiiOnCall.vue";
import Keep from "./Keep.vue";
import Kook from "./Kook.vue";
import Kudosity from "./Kudosity.vue";
import Kwtsms from "./Kwtsms.vue";
import Line from "./Line.vue";
import LunaSea from "./LunaSea.vue";
import MeowPush from "./MeowPush.vue";
import Matrix from "./Matrix.vue";
import Mattermost from "./Mattermost.vue";
import NextcloudTalk from "./NextcloudTalk.vue";
import Nostr from "./Nostr.vue";
import NotifyApp from "./NotifyApp.vue";
import Ntfy from "./Ntfy.vue";
import Opush from "./Opush.vue";
import Octopush from "./Octopush.vue";
import OneChat from "./OneChat.vue";
import OneBot from "./OneBot.vue";
import Onesender from "./Onesender.vue";
import Ooredoo from "./Ooredoo.vue";
import Opsgenie from "./Opsgenie.vue";
import OpsiMate from "./OpsiMate.vue";
import JiraServiceManagement from "./JiraServiceManagement.vue";
import PagerDuty from "./PagerDuty.vue";
import TeamPager from "./TeamPager.vue";
import FlashDuty from "./FlashDuty.vue";
import Flowtriq from "./Flowtriq.vue";
import PagerTree from "./PagerTree.vue";
import Pinglet from "./Pinglet.vue";
import Plivo from "./Plivo.vue";
import PromoSMS from "./PromoSMS.vue";
import Pumble from "./Pumble.vue";
import Pushbullet from "./Pushbullet.vue";
import PushDeer from "./PushDeer.vue";
import Pushmark from "./Pushmark.vue";
import Pushover from "./Pushover.vue";
import PushPlus from "./PushPlus.vue";
import Pushy from "./Pushy.vue";
import RocketChat from "./RocketChat.vue";
import ServerChan from "./ServerChan.vue";
import SerwerSMS from "./SerwerSMS.vue";
import Signal from "./Signal.vue";
import Signalgrid from "./Signalgrid.vue";
import SMSGateway from "./SMSGateway.vue";
import SMSManager from "./SMSManager.vue";
import SMSPartner from "./SMSPartner.vue";
import Slack from "./Slack.vue";
import Squadcast from "./Squadcast.vue";
import SMSEagle from "./SMSEagle.vue";
import Stackfield from "./Stackfield.vue";
import STMP from "./SMTP.vue";
import MicrosoftGraph from "./MicrosoftGraph.vue";
import Teams from "./Teams.vue";
import TechulusPush from "./TechulusPush.vue";
import Telegram from "./Telegram.vue";
import Teltonika from "./Teltonika.vue";
import Telnyx from "./Telnyx.vue";
import Threema from "./Threema.vue";
import Trigv from "./Trigv.vue";
import Twilio from "./Twilio.vue";
import Webhook from "./Webhook.vue";
import WeCom from "./WeCom.vue";
import GoAlert from "./GoAlert.vue";
import ZohoCliq from "./ZohoCliq.vue";
import Splunk from "./Splunk.vue";
import SpugPush from "./SpugPush.vue";
import SevenIO from "./SevenIO.vue";
import SelfPing from "./SelfPing.vue";
import Whapi from "./Whapi.vue";
import WAHA from "./WAHA.vue";
import Whatsapp360messenger from "./360messenger.vue";
import Evolution from "./Evolution.vue";
import OpenWa from "./OpenWa.vue";
import Cellsynt from "./Cellsynt.vue";
import WPush from "./WPush.vue";
import WxPusher from "./WxPusher.vue";
import SIGNL4 from "./SIGNL4.vue";
import SendGrid from "./SendGrid.vue";
import TurboSMTP from "./TurboSMTP.vue";
import Brevo from "./Brevo.vue";
import YZJ from "./YZJ.vue";
import AmootSMS from "./AmootSMS.vue";
import SMSPlanet from "./SMSPlanet.vue";
import SMSIR from "./SMSIR.vue";
import Webpush from "./Webpush.vue";
import HaloPSA from "./HaloPSA.vue";
import Resend from "./Resend.vue";
import Max from "./Max.vue";
import VK from "./VK.vue";
import VKTeams from "./VKTeams.vue";
import Milky from "./Milky.vue";

/**
 * Manage all notification form.
 * @type { Record<string, any> }
 */
const NotificationFormList = {
    alerta: Alerta,
    AlertNow: AlertNow,
    AliyunSMS: AliyunSMS,
    apprise: Apprise,
    bale: Bale,
    Bark: Bark,
    echonotify: EchoNotify,
    bearsms: BearSMS,
    Bitrix24: Bitrix24,
    ClickUp: ClickUp,
    clicksendsms: ClickSendSMS,
    CallMeBot: CallMeBot,
    amootsms: AmootSMS,
    smsc: SMSC,
    smsir: SMSIR,
    DingDing: DingDing,
    discord: Discord,
    fluxer: Fluxer,
    Elks: Elks,
    egosms: EgoSMS,
    Feishu: Feishu,
    FreeMobile: FreeMobile,
    GoogleChat: GoogleChat,
    GoogleSheets: GoogleSheets,
    gorush: Gorush,
    gotify: Gotify,
    GrafanaOncall: GrafanaOncall,
    HomeAssistant: HomeAssistant,
    Indigo: Indigo,
    HeiiOnCall: HeiiOnCall,
    Keep: Keep,
    Kook: Kook,
    kudosity: Kudosity,
    kwtsms: Kwtsms,
    line: Line,
    lunasea: LunaSea,
    meowpush: MeowPush,
    matrix: Matrix,
    mattermost: Mattermost,
    nextcloudtalk: NextcloudTalk,
    nostr: Nostr,
    notifyapp: NotifyApp,
    ntfy: Ntfy,
    opush: Opush,
    octopush: Octopush,
    OneChat: OneChat,
    OneBot: OneBot,
    Onesender: Onesender,
    Ooredoo: Ooredoo,
    Opsgenie: Opsgenie,
    OpsiMate: OpsiMate,
    JiraServiceManagement: JiraServiceManagement,
    PagerDuty: PagerDuty,
    TeamPager: TeamPager,
    FlashDuty: FlashDuty,
    Flowtriq: Flowtriq,
    PagerTree: PagerTree,
    pinglet: Pinglet,
    plivo: Plivo,
    promosms: PromoSMS,
    pumble: Pumble,
    pushbullet: Pushbullet,
    PushByTechulus: TechulusPush,
    PushDeer: PushDeer,
    Pushmark: Pushmark,
    pushover: Pushover,
    PushPlus: PushPlus,
    pushy: Pushy,
    "rocket.chat": RocketChat,
    serwersms: SerwerSMS,
    signal: Signal,
    signalgrid: Signalgrid,
    SIGNL4: SIGNL4,
    SMSGateway: SMSGateway,
    SMSManager: SMSManager,
    SMSPartner: SMSPartner,
    slack: Slack,
    squadcast: Squadcast,
    SMSEagle: SMSEagle,
    smtp: STMP,
    MicrosoftGraph: MicrosoftGraph,
    stackfield: Stackfield,
    teams: Teams,
    telegram: Telegram,
    Teltonika: Teltonika,
    telnyx: Telnyx,
    threema: Threema,
    trigv: Trigv,
    twilio: Twilio,
    Splunk: Splunk,
    SpugPush: SpugPush,
    webhook: Webhook,
    WeCom: WeCom,
    GoAlert: GoAlert,
    ServerChan: ServerChan,
    ZohoCliq: ZohoCliq,
    SevenIO: SevenIO,
    selfping: SelfPing,
    whapi: Whapi,
    evolution: Evolution,
    openwa: OpenWa,
    notifery: Notifery,
    waha: WAHA,
    Whatsapp360messenger: Whatsapp360messenger,
    gtxmessaging: GtxMessaging,
    Cellsynt: Cellsynt,
    WPush: WPush,
    WxPusher: WxPusher,
    SendGrid: SendGrid,
    TurboSMTP: TurboSMTP,
    Brevo: Brevo,
    Resend: Resend,
    YZJ: YZJ,
    SMSPlanet: SMSPlanet,
    Webpush: Webpush,
    HaloPSA: HaloPSA,
    max: Max,
    VK: VK,
    VKTeams: VKTeams,
    Milky: Milky,
};

export default NotificationFormList;
