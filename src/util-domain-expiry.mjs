/**
 * Schedule a domain-expiry check and ignore it once the form is gone.
 * @param {object} form Monitor form
 * @param {number} delay Milliseconds to wait
 * @param {() => object} readData Current monitor fields
 * @param {(data: object, done: Function) => void} emit Socket emit
 * @param {(key: string, meta?: object) => string} translate Translator
 * @returns {void}
 */
export function scheduleDomainExpiryCheck(form, delay, readData, emit, translate) {
    if (form.checkDomainDebounce != null) {
        clearTimeout(form.checkDomainDebounce);
    }

    if (!form.showDomainExpiryNotification) {
        form.domainExpiryUnsupportedReason = null;
        return;
    }

    form.checkDomainDebounce = setTimeout(() => {
        if (form._isDestroyed) {
            return;
        }
        const data = readData();
        emit(data, (res) => {
            if (form._isDestroyed) {
                return;
            }
            if (!res.ok) {
                form.domainExpiryUnsupportedReason = res.msgi18n ? translate(res.msg, res.meta) : res.msg;
            } else {
                form.domainExpiryUnsupportedReason = null;
            }
        });
    }, delay);
}
