package higra.api.com.higra.web;

import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.*;

class WorkOrderTests {
    @TempDir Path dir;

    @Test
    void completesOnceAndRestoresTheEntireOrder() throws Exception {
        var json = JsonMapper.builder().build();
        var registry = new EquipmentController(dir.resolve("source").toString(), json);
        var destination = new EquipmentController(dir.resolve("target").toString(), json);
        var today = LocalDate.now();
        var registration = new EquipmentController.Registration("Poço sul", "anfibia", 0d, 0d);
        var pump = registry.create(registration);
        var id = UUID.randomUUID();
        var task = new EquipmentController.OrderRequest("Revisar vedação", "Ana", today.plusDays(2));
        var closed = new EquipmentController.Service(today, "Selo revisado", today.plusDays(30));
        registry.openOrder(pump.id(), id, task);
        assertThat(registry.openOrder(pump.id(), id, task).workOrders()).hasSize(1);
        assertThatThrownBy(() -> registry.finishOrder(pump.id(), id, closed)).hasMessageContaining("409");
        registry.startOrder(pump.id(), id);
        registry.finishOrder(pump.id(), id, closed);
        var saved = registry.finishOrder(pump.id(), id, closed);
        assertThat(saved.maintenance()).hasSize(1);
        assertThat(saved.maintenance().getFirst().id()).isEqualTo(id);
        assertThat(registry.update(pump.id(), registration)).isEqualTo(saved);
        var backup = registry.exportBackup();
        destination.restore(new EquipmentController.Restore(backup, List.of(pump.id())));
        assertThat(destination.detail(pump.id())).isEqualTo(saved);
    }

    @Test
    void acceptsPreviousBackupsWithoutOrders() throws Exception {
        var registry = new EquipmentController(dir.toString(), JsonMapper.builder().build());
        var id = UUID.randomUUID();
        var old = new EquipmentController.PumpBackup(id,
            new EquipmentController.Registration("Antiga", "tga", 0d, 0d), List.of(), null);
        var backup = new EquipmentController.Backup("higra-cadastros", 1, List.of(old));
        registry.restore(new EquipmentController.Restore(backup, List.of(id.toString())));
        assertThat(registry.detail(id.toString()).workOrders()).isEmpty();
    }
}
